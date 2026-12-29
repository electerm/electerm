const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/components/terminal/shell.js')
const loadTracker = () => import('../../client/components/terminal/command-tracker-addon.js')

// Issue #4610: telnet to a Huawei VRP switch. The remote `$SHELL` probe was
// answered with a CLI error banner, which was read as "some sh-compatible
// shell", so the PS1 integration script was typed into a device that cannot
// run `eval`. The device echoed it, the screen stayed frozen for the whole
// suppression window and the text ended up in the scrollback.
describe('remote shell probe parsing', () => {
  test('reads a normal shell path', async () => {
    const { parseRemoteShell } = await load()
    assert.equal(parseRemoteShell('/bin/bash\n'), 'bash')
    assert.equal(parseRemoteShell('/usr/local/bin/zsh'), 'zsh')
    assert.equal(parseRemoteShell('/usr/bin/fish\n'), 'fish')
    assert.equal(parseRemoteShell('/bin/dash\n'), 'sh')
  })

  test('is not fooled by an error banner or a prompt', async () => {
    const { parseRemoteShell } = await load()
    // Huawei VRP answers an unknown command like this
    assert.equal(parseRemoteShell('Error: Unrecognized command found at \'^\' position.\n'), '')
    assert.equal(parseRemoteShell('<HUAWEI>'), '')
    assert.equal(parseRemoteShell('% Invalid input detected\n'), '')
    // empty answer: $SHELL unset, or the command was swallowed
    assert.equal(parseRemoteShell(''), '')
    assert.equal(parseRemoteShell('   \r\n'), '')
    assert.equal(parseRemoteShell(undefined), '')
  })

  test('only accepts the exact path of a supported shell', async () => {
    const { parseRemoteShell } = await load()
    for (const output of [
      '/usr/bin/cli',
      '/usr/bin/nu',
      '/bin/tcsh',
      '/bin/bash\n/usr/bin/cli',
      '/bin/bash --login',
      'bash',
      '/bin/bash\x00'
    ]) {
      assert.equal(parseRemoteShell(output), '', JSON.stringify(output))
    }
  })

  test('requires a successful exec result without stderr or timeout', async () => {
    const { parseRemoteShellProbe } = await load()
    assert.equal(parseRemoteShellProbe({ exitCode: 0, stdout: '/bin/bash\n', stderr: '', timedOut: false }), 'bash')
    for (const result of [
      { exitCode: 0, stdout: '/bin/bash\n', stderr: '', timedOut: true },
      { exitCode: 1, stdout: '/bin/bash\n', stderr: '', timedOut: false },
      { exitCode: null, stdout: '/bin/bash\n', stderr: '', timedOut: false },
      { exitCode: 0, stdout: '/bin/bash\n', stderr: 'profile failed', timedOut: false },
      { exitCode: 0, stdout: '/usr/bin/cli\n', stderr: '', timedOut: false }
    ]) {
      assert.equal(parseRemoteShellProbe(result), '')
    }
  })
})

describe('shell detection', () => {
  test('recognizes PowerShell, including a full path and pwsh', async () => {
    const { detectShellType } = await load()
    for (const shell of [
      'powershell',
      'powershell.exe',
      'pwsh',
      'pwsh.exe',
      'System32/WindowsPowerShell/v1.0/powershell.exe',
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      '"C:\\Program Files\\PowerShell\\7\\pwsh.exe"'
    ]) {
      assert.equal(detectShellType(shell), 'powershell', shell)
    }
  })

  // cmd is detected only so that nothing is injected into it: it cannot run any
  // script we have, and the POSIX `sh` default used to be the wrong answer.
  test('detects cmd without falling back to sh', async () => {
    const { detectShellType, shellIntegrationTypes } = await load()
    assert.equal(detectShellType('System32/cmd.exe'), 'cmd')
    assert.equal(detectShellType('C:\\Windows\\System32\\cmd.exe'), 'cmd')
    assert.equal(shellIntegrationTypes.has('cmd'), false)
  })

  test('leaves the POSIX detection alone', async () => {
    const { detectShellType } = await load()
    assert.equal(detectShellType('/bin/bash'), 'bash')
    assert.equal(detectShellType('/bin/zsh'), 'zsh')
    assert.equal(detectShellType('/usr/bin/fish'), 'fish')
    assert.equal(detectShellType('/bin/dash'), 'sh')
    assert.equal(detectShellType(''), 'sh')
    assert.equal(detectShellType(undefined), 'sh')
  })
})

describe('Bash prompt integration', { skip: process.platform === 'win32' }, () => {
  const start = '\x1b]633;A\x07'
  const end = '\x1b]633;B\x07'

  async function runBash (...setup) {
    const { execFileSync } = require('node:child_process')
    const { getShellIntegrationCommand } = await load()
    return execFileSync('bash', ['--noprofile', '--norc', '--noediting', '-i'], {
      // Bash writes the prompt to stderr and the integration writes to stdout.
      input: ['exec 2>&1', ...setup, getShellIntegrationCommand('bash').trimEnd(), 'false', 'exit 0'].join('\n'),
      env: { PATH: process.env.PATH, TERM: 'dumb', PS1: 'build$ ', HISTFILE: '/dev/null' },
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8'
    })
  }

  test('marks a static prompt exactly once on each redraw', async () => {
    const output = await runBash()
    assert.ok(!output.includes('\x1b]633;E;export ELECTERM_SHELL_INTEGRATION=1\x07'))
    assert.equal(output.split(start + 'build$ ' + end).length - 1, 2)
    assert.equal(output.split(end).length - 1, 2)
  })

  test('marks the prompt after the user hooks rebuild it', async () => {
    const output = await runBash(
      'set_prompt() { PS1="status=$?"; }',
      'finish_prompt() { PS1+=" ready$ "; }',
      // Modern Bash runs each array entry. Older versions take a command string.
      'if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then PROMPT_COMMAND=(set_prompt finish_prompt); else PROMPT_COMMAND="set_prompt; finish_prompt;"; fi'
    )
    assert.ok(output.includes(start + 'status=1 ready$ ' + end), output)
    assert.equal(output.split(end).length - 1, 2)
  })

  test('keeps reporting commands, exit status and cwd with a read-only PS1', async () => {
    const output = await runBash('readonly PS1')
    assert.ok(output.includes('\x1b]633;E;false\x07\x1b]633;C\x07'), output)
    assert.ok(output.includes('\x1b]633;D;1\x07\x1b]633;P;Cwd='), output)
    assert.ok(output.includes(start + 'build$ '), output)
    assert.ok(!output.includes(end))
  })

  // A child bash inherits the exported marker but NOT PROMPT_COMMAND or the
  // DEBUG trap. A marker-only guard skipped the reinstall there, so the child
  // never reported a cwd and SFTP follow froze at the parent's last path.
  test('installs even when the marker was inherited without the hooks', async () => {
    const output = await runBash('export ELECTERM_SHELL_INTEGRATION=1')
    assert.ok(output.includes('\x1b]633;P;Cwd='), output)
  })

  // The child-shell half of the same bug, deterministic without a pty: a
  // fresh bash started with the marker in its environment (what `bash`, `su`
  // or a login shell hands down) has no hooks. The injection must install
  // them anyway. (True interactive nesting shares the pty line discipline and
  // is covered by the e2e path-follow spec; piped stdin can not model it -
  // the parent's read-ahead steals the child's input.)
  test('a child shell started with the marker installs the hooks anyway', async () => {
    const { execFileSync } = require('node:child_process')
    const { getShellIntegrationCommand } = await load()
    const output = execFileSync('bash', ['--noprofile', '--norc', '--noediting', '-i'], {
      input: [
        'exec 2>&1',
        getShellIntegrationCommand('bash').trimEnd(),
        'cd /tmp',
        'exit 0'
      ].join('\n'),
      env: {
        PATH: process.env.PATH,
        TERM: 'dumb',
        PS1: 'build$ ',
        HISTFILE: '/dev/null',
        ELECTERM_SHELL_INTEGRATION: '1'
      },
      encoding: 'utf8',
      timeout: 15000
    })
    assert.ok(output.includes('\x1b]633;P;Cwd=/tmp'), output)
  })

  test('repairs functions referenced by an inherited scalar prompt without duplicating its entries', async () => {
    const { execFileSync } = require('node:child_process')
    const { getShellIntegrationCommand } = await load()
    const inherited = '__e_cmd; PS1="child$ "\n__e_prompt_end'
    const output = execFileSync('bash', ['--noprofile', '--norc', '--noediting', '-i'], {
      input: [
        getShellIntegrationCommand('bash').trimEnd(),
        'cd /tmp',
        'printf "\\x3centry>%s\\x3c/entry>" "${PROMPT_COMMAND[@]}"', // eslint-disable-line no-template-curly-in-string
        'exit 0'
      ].join('\n'),
      env: { PATH: process.env.PATH, TERM: 'dumb', HISTFILE: '/dev/null', PROMPT_COMMAND: inherited },
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 15000
    })
    assert.ok(output.includes('\x1b]633;P;Cwd=/tmp\x07'), output)
    assert.ok(output.includes('\x1b]633;E;cd /tmp\x07'), output)
    assert.deepEqual([...output.matchAll(/<entry>([^<]*)<\/entry>/g)].map(match => match[1]), [inherited])
  })

  // The marker is exported only after the hooks are in: when the install
  // fails halfway (a readonly PROMPT_COMMAND), it must stay empty so the next
  // attempt is not blocked by a stale "already injected" answer.
  test('a failed install leaves the marker empty', async () => {
    const { execFileSync } = require('node:child_process')
    const { getShellIntegrationCommand } = await load()
    const output = execFileSync('bash', ['--noprofile', '--norc', '--noediting', '-i'], {
      input: [
        'exec 2>&1',
        'readonly PROMPT_COMMAND=orig',
        getShellIntegrationCommand('bash').trimEnd(),
        'echo "MARKER=[$ELECTERM_SHELL_INTEGRATION]"',
        'exit 0'
      ].join('\n'),
      env: { PATH: process.env.PATH, TERM: 'dumb', PS1: 'build$ ', HISTFILE: '/dev/null' },
      encoding: 'utf8',
      timeout: 15000
    })
    assert.ok(output.includes('MARKER=[]'), output)
    assert.ok(!output.includes('\x1b]633;P;Cwd='), output)
  })
})

describe('sh prompt integration', { skip: process.platform === 'win32' }, () => {
  // Installs the integration twice, as a nested shell does, and returns PS1 as
  // the shell stores it, before the shell expands it to draw the prompt.
  async function installOver (ps1, ashVersion = '') {
    const { execFileSync } = require('node:child_process')
    const { getInlineShellIntegration } = await load()
    const install = getInlineShellIntegration('sh')
    // Non-interactive sh on macOS clears an inherited PS1 at startup.
    // Control the shell identifiers separately from the host's /bin/sh.
    const setup = 'PS1="$1"; unset BASH_VERSION; BB_ASH_VERSION="$2"'
    const script = `${setup}; ${install}; ${install}; printf %s "$PS1"`
    return execFileSync('sh', ['-c', script, 'prompt-test', ps1, ashVersion], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8'
    })
  }
  const marker = '$(printf "\\033]633;P;Cwd=%s\\a\\033]633;A\\a" "$PWD")'

  // BusyBox counted the marker as visible text, so on Alpine and OpenWrt long
  // commands wrapped too early and arrow keys drew over earlier output.
  test('hides the marker from the width of BusyBox prompts with escapes', async () => {
    for (const ps1 of [
      '\\w \\$ ',
      '\\h:\\w\\$ ',
      '\\t lab$ ',
      '\\[\\e]0;\\u@\\h: \\w\\a\\]\\u@\\h:\\w\\$ '
    ]) {
      assert.equal(await installOver(ps1, '1.36.1'), `\\[${marker}\\]${ps1}`)
    }
  })

  test('leaves printf colors and literal dollars in dash and ksh prompts unbracketed', async () => {
    for (const ps1 of [
      String.raw`$(printf "\033[32m")lab$ $(printf "\033[0m")`,
      String.raw`$(printf "\033[32m")lab\$ $(printf "\033[0m")`
    ]) {
      assert.equal(await installOver(ps1), marker + ps1)
    }
  })

  test('adds no brackets to a prompt without escapes', async () => {
    assert.equal(await installOver('router# ', '1.36.1'), `${marker}router# `)
    assert.equal(await installOver('$ '), `${marker}$ `)
    assert.equal(await installOver(''), `${marker}# `)
  })
})

// The guards must key on the installed hook, not the exported marker, on
// every shell: the marker survives into child shells that lost the hooks.
describe('injection guards', () => {
  test('bash exports after installing PROMPT_COMMAND and before tracking commands', async () => {
    const { getInlineShellIntegration } = await load()
    const cmd = getInlineShellIntegration('bash')
    assert.ok(cmd.includes('! declare -F __e_cmd'))
    assert.ok(!cmd.includes('-z "${ELECTERM_SHELL_INTEGRATION'), 'no marker-only guard')
    const mark = cmd.indexOf('export ELECTERM_SHELL_INTEGRATION=1')
    assert.ok(cmd.indexOf('PROMPT_COMMAND="__e_cmd') < mark)
    assert.ok(mark < cmd.indexOf("trap '__e_pre' DEBUG"))
  })

  test('zsh guards on the precmd hook array and exports the marker last', async () => {
    const { getInlineShellIntegration } = await load()
    const cmd = getInlineShellIntegration('zsh')
    assert.match(cmd, /\[\[ "\$\{precmd_functions\[\*\]\}" != \*__e_precmd\* \]\]/)
    assert.ok(
      cmd.indexOf('export ELECTERM_SHELL_INTEGRATION=1') > cmd.indexOf('preexec_functions+=(__e_preexec)'),
      'marker exported after the hooks'
    )
  })

  test('sh guards on the PS1 marker and exports the variable last', async () => {
    const { getInlineShellIntegration } = await load()
    const cmd = getInlineShellIntegration('sh')
    assert.ok(cmd.includes('if case "$PS1" in'), cmd)
    assert.ok(
      cmd.indexOf('export ELECTERM_SHELL_INTEGRATION=1') > cmd.lastIndexOf('PS1='),
      'variable exported after the prompt is installed'
    )
  })

  test('fish guards on the prompt function', async () => {
    const { getInlineShellIntegration } = await load()
    const cmd = getInlineShellIntegration('fish')
    assert.ok(cmd.includes('not functions -q __e_prompt'), cmd)
    assert.ok(
      cmd.indexOf('set -g ELECTERM_SHELL_INTEGRATION 1') > cmd.indexOf('function __e_postexec'),
      'marker set after the hooks'
    )
  })
})

// #4737: PowerShell has no PROMPT_COMMAND, so the prompt function is wrapped.
// It is what tells the app the live cwd a ctrl+clicked relative path is
// resolved against. A Windows local pty gets the script as a spawn argument
// (see powershell-spawn-integration.spec.js); typing it is only left for `pwsh`
// used as a local shell on macOS/Linux.
describe('PowerShell shell integration', () => {
  test('is sent raw and reports the cwd from the prompt', async () => {
    const { getShellIntegrationCommand } = await load()
    const cmd = getShellIntegrationCommand('powershell')
    // `eval '...'` is bash syntax, not PowerShell
    assert.equal(cmd.includes("eval '"), false)
    assert.equal(cmd.endsWith('\r'), true)
    assert.match(cmd, /ELECTERM_SHELL_INTEGRATION/)
    assert.match(cmd, /633;P;Cwd=/)
    assert.match(cmd, /633;A/)
    // the path is escaped the way OSC 633 expects (`\` -> `\\`, `;` -> `\x3b`)
    assert.ok(cmd.includes(String.raw`.Replace('\','\\')`), 'doubles the backslashes')
    assert.ok(cmd.includes(String.raw`.Replace(';','\x3b')`), 'escapes the semicolons')
    // and the user's own prompt still has to be drawn, before anything is
    // written: oh-my-posh reads `$?` first, and [Console]::Write resets it
    assert.ok(
      cmd.includes('$x=if($global:__e_prompt){& $global:__e_prompt}else{'),
      'calls the original prompt first'
    )
    // the same string travels as one command line argument to powershell.exe
    assert.equal(cmd.includes('"'), false, 'no double quotes')
  })
})

describe('OSC 633 value unescaping', () => {
  const deserialize = async (value) => {
    const { CommandTrackerAddon } = await loadTracker()
    return new CommandTrackerAddon()._deserializeOscValue(value)
  }

  test('collapses escaped backslashes', async () => {
    assert.equal(await deserialize('D:\\\\work\\\\project'), 'D:\\work\\project')
  })

  test('decodes escaped semicolons', async () => {
    assert.equal(await deserialize('E:\\\\a\\x3bb'), 'E:\\a;b')
  })

  // A Windows path may contain the characters `\x` followed by hex digits. The
  // old two-pass version decoded `\x..` *before* collapsing `\\`, so `D:\\x86`
  // came back as `D:V`: every path with a directory starting with `x`+hex broke.
  test('does not read a real backslash as the start of an escape', async () => {
    assert.equal(await deserialize('D:\\\\x86\\\\build'), 'D:\\x86\\build')
    assert.equal(await deserialize('C:\\\\x41bc'), 'C:\\x41bc')
  })

  test('keeps a lone backslash and unknown escapes as they are', async () => {
    assert.equal(await deserialize('C:\\work\\z'), 'C:\\work\\z')
    assert.equal(await deserialize('a\\qb'), 'a\\qb')
    assert.equal(await deserialize(''), '')
  })

  test('round-trips a path containing a semicolon', async () => {
    const { CommandTrackerAddon } = await loadTracker()
    const path = 'D:\\work;x\\[a]\\b'
    const escaped = path.replace(/\\/g, '\\\\').replace(/;/g, '\\x3b')
    assert.equal(new CommandTrackerAddon()._deserializeOscValue(escaped), path)
  })
})
