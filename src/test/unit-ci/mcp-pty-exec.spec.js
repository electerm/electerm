const { describe, test, before } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')

const load = () => import('../../client/components/terminal/pty-exec-wrapper.js')

// Shells that may not be installed everywhere: both real-shell suites below
// skip instead of failing when the binary is missing.
function canRun (exe, args) {
  try {
    execFileSync(exe, args, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// PowerShell 7 is an optional install; 5.1 ships with Windows.
const hasPwsh = () => canRun('pwsh', ['-NoProfile', '-Command', 'exit 0'])
const hasSh = () => canRun('sh', ['-c', 'exit 0'])

const marker = '__ET_EXEC_abc1234__'

describe('MCP and Agent terminal context', () => {
  test('prefers the launched shell and reads metadata without executing probes', async () => {
    const { getTerminalContext } = await import('../../client/components/terminal/terminal-context.js')
    const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.js')
    const cmdAddon = new CommandTrackerAddon()
    cmdAddon._handleOsc633('P;Cwd=C:\\work')
    cmdAddon._handleOsc633('P;PowerShellVersion=7.5.1')
    const term = { localShell: 'C:/Program Files/PowerShell/7/pwsh.exe', cmdAddon }
    assert.deepEqual(getTerminalContext({}, term, 'win32'), {
      type: 'local',
      platform: 'win32',
      shell: 'pwsh',
      shellSource: 'session',
      shellVersion: '7.5.1',
      cwd: 'C:\\work',
      executionMode: 'pty'
    })
    cmdAddon._handleOsc633('P;PowerShellVersion=invalid')
    assert.equal(getTerminalContext({}, term, 'win32').shellVersion, null)
  })

  test('separates SSH and device sessions from the local platform and settings', async () => {
    const { getTerminalContext } = await import('../../client/components/terminal/terminal-context.js')
    const startupQueue = { shellType: 'bash', getLocalExec: () => ({ shell: 'cmd.exe' }) }
    const term = { startupQueue }
    assert.equal(getTerminalContext({}, term, 'win32').shell, 'cmd')
    assert.deepEqual(getTerminalContext({ host: 'example' }, term, 'win32'), {
      type: 'ssh',
      platform: 'unknown',
      shell: 'bash',
      shellSource: 'startup',
      shellVersion: null,
      cwd: null,
      executionMode: 'exec'
    })
    assert.equal(getTerminalContext({ type: 'rdp' }, term, 'win32').executionMode, 'unknown')
    for (const type of ['serial', 'telnet']) {
      const ctx = getTerminalContext({ type }, term, 'win32')
      assert.equal(ctx.shell, 'unknown')
      assert.equal(ctx.platform, 'unknown')
      assert.equal(ctx.executionMode, 'pty')
    }
  })
})

// `execute_electerm_command` in PTY mode types one line into the tab's shell.
// A wrapper written for the wrong shell prints no end sentinel, so the call
// waits out its whole timeout even though the command already ran (#4946).
describe('pty exec wrapper', () => {
  test('picks the wrapper from the shell the tab actually runs', async () => {
    const { ptyExecShellKind } = await load()
    for (const shell of [
      'System32/WindowsPowerShell/v1.0/powershell.exe',
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"'
    ]) {
      assert.equal(ptyExecShellKind(shell, true), 'powershell', shell)
    }
    for (const shell of ['System32/cmd.exe', 'C:\\Windows\\System32\\cmd.exe']) {
      assert.equal(ptyExecShellKind(shell, true), 'cmd', shell)
    }
    for (const shell of ['/bin/bash', '/bin/zsh', '/usr/bin/fish', 'wsl.exe', '/bin/sh']) {
      assert.equal(ptyExecShellKind(shell, false), 'posix', shell)
    }
    // A POSIX shell configured on Windows (git-bash, WSL) stays POSIX.
    assert.equal(ptyExecShellKind('C:\\Program Files\\Git\\bin\\bash.exe', true), 'posix')
    // An unset shell means the platform default runs.
    assert.equal(ptyExecShellKind('', true), 'powershell')
    assert.equal(ptyExecShellKind('', false), 'posix')
    assert.equal(ptyExecShellKind(undefined, false), 'posix')
  })

  test('POSIX wrapper keeps the subshell and $?', async () => {
    const { createPtyExecLine } = await load()
    assert.equal(
      createPtyExecLine({ command: 'echo hi; exit 1', marker }),
      `echo "${marker}S"; ( echo hi; exit 1 ); echo "${marker}E$?"`
    )
  })

  test('cmd only runs bare drive switches and simple session changes in the parent', async () => {
    const { createPtyExecLine } = await load()
    const wrap = command => createPtyExecLine({ command, marker, shell: 'cmd.exe' })
    for (const command of ['C:\\tools\\build.cmd', 'C:build.cmd', 'set.cmd', 'cd.bat']) {
      assert.match(wrap(command), /"%ComSpec%" \/d \/s \/c /)
    }
    for (const command of ['C:', 'cd /d C:\\work', 'set "NAME=a&b"']) {
      assert.doesNotMatch(wrap(command), /"%ComSpec%" \/d \/s \/c /)
    }
  })

  test('cmd rejects multiple input lines before the terminal can merge or submit them', async () => {
    const { createPtyExecLine } = await load()
    const wrap = command => createPtyExecLine({ command, marker, shell: 'cmd.exe' })
    assert.throws(() => wrap('echo !D!'), /delayed expansion/)
    assert.throws(() => wrap('echo a\tb'), /control characters/)
    for (const newline of ['\n', '\r', '\r\n']) {
      assert.throws(() => wrap('echo one' + newline + 'echo two'), /Use & or &&/)
      assert.equal(wrap('echo one & echo two' + newline), wrap('echo one & echo two'))
    }
  })

  test('a blank command still emits both sentinels', async () => {
    const { createPtyExecLine } = await load()
    for (const [shell, isWindows] of [['/bin/bash', false], ['powershell.exe', true], ['cmd.exe', true]]) {
      for (const command of ['', '   ', '\t\n']) {
        const line = createPtyExecLine({ command, marker, shell, isWindows })
        // An empty statement is a syntax error in all three shells, and a
        // failed line prints no end sentinel at all.
        assert.ok(!/&\s*&/.test(line), `${shell}: empty statement in ${line}`)
        assert.ok(!/(?:^|\s)\(\s*\)/.test(line), `${shell}: empty block in ${line}`)
        assert.ok(line.includes(`${marker}S`), line)
        assert.ok(line.includes(`${marker}E`), line)
      }
    }
  })

  test('every wrapper is one line, so one Enter runs it', async () => {
    const { createPtyExecLine } = await load()
    for (const [shell, isWindows] of [['/bin/bash', false], ['pwsh.exe', true], ['cmd.exe', true]]) {
      const line = createPtyExecLine({ command: 'echo a; echo b', marker, shell, isWindows })
      assert.ok(!line.includes('\n') && !line.includes('\r'), `${shell}: wrapper adds a line break`)
    }
  })

  test('exit matcher reads the sentinel and its status', async () => {
    const { createPtyExitMatcher } = await load()
    const read = createPtyExitMatcher(marker)
    assert.equal(read(`${marker}E0`), 0)
    assert.equal(read(`  ${marker}E128  `), 128)
    assert.equal(read(`${marker}ETrue`), 0)
    assert.equal(read(`${marker}EFalse`), 1)
    assert.equal(read(`${marker}Etrue`), 0)
    // Remain compatible with signed markers from older wrappers.
    assert.equal(read(`${marker}E-1073741819`), -1073741819)
    // Output that merely contains the marker is not the sentinel.
    assert.equal(read(`${marker}E`), null)
    assert.equal(read(`PS C:\\> ${marker}E0`), null)
    assert.equal(read(`${marker}S`), null)
    assert.equal(read(''), null)
    assert.equal(read(undefined), null)
    // A different run's marker must not match.
    assert.equal(createPtyExitMatcher('__ET_EXEC_other__')(`${marker}E0`), null)
  })
})

// The sentinels are only useful if the real shell accepts the line, which is
// what broke in #4946: PowerShell rejects `( a; b )`, and its `$?` is not a
// number. Run each wrapper through the actual Windows shells. Everything here
// is self-contained: no repo state, no extra tools, no drive letters.
describe('pty exec wrapper on real Windows shells', { skip: process.platform !== 'win32' }, () => {
  const marker = '__ET_EXEC_real123__'
  let createPtyExecLine = null
  let createPtyExitMatcher = null

  before(async () => {
    ({ createPtyExecLine, createPtyExitMatcher } = await load())
  })

  function outputLines (exe, line) {
    // cmd.exe does not decode the backslash-quoted arguments Node normally
    // builds for Windows executables. Use /s to strip just the outer quotes.
    const cmd = exe === 'cmd.exe'
    const args = cmd ? ['/d', '/s', '/c', `"${line}"`] : ['-NoProfile', '-Command', line]
    let out
    try {
      out = execFileSync(exe, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsVerbatimArguments: cmd
      })
    } catch (e) {
      // A nonzero exit status is the point of most of these cases.
      out = (e.stdout || '') + (e.stderr || '')
    }
    return out.split(/\r?\n/)
  }

  function run (exe, line) {
    const read = createPtyExitMatcher(marker)
    return outputLines(exe, line).map(read).filter(code => code !== null)
  }

  // Run `prefix` first in the same shell invocation, so the wrapper starts with
  // the status an earlier command in a live tab would have left behind.
  function withPrefix (exe, prefix, line) {
    return run(exe, prefix + (exe === 'cmd.exe' ? ' & ' : '; ') + line)
  }

  for (const shell of ['powershell.exe', 'pwsh.exe']) {
    const line = command => createPtyExecLine({ command, marker, shell })
    const skip = shell === 'pwsh.exe' && !hasPwsh()
    test(`${shell} reports binary status and keeps the session alive`, { skip }, () => {
      for (const [command, code] of [
        ['cmd /c exit 7', 1],
        ['cmd /c exit 7; Write-Output ok', 0],
        ['cmd /c "echo warning 1>&2 & exit /b 0"', 0],
        ['cmd /c exit 7; exit 0', 0],
        ['return cmd /c exit 7', 1],
        ['return (Get-Item electerm-no-such-file)', 1],
        ['Write-Error oops; exit 0', 0],
        ['Get-Item electerm-no-such-file -ErrorAction Ignore', 1],
        ['Write-Output hello | cmd /c exit 7', 1],
        ['exit 0', 0],
        ['exit 7', 1]
      ]) {
        const lines = outputLines(shell, line(command) + '; Write-Output alive')
        assert.deepEqual(lines.filter(Boolean).slice(-2), [marker + 'E' + code, 'alive'], command)
      }
    })

    test(`${shell} captures formatted output, literal tabs, partial lines and errors`, { skip }, () => {
      assert.deepEqual(withPrefix(shell, 'cmd /c exit 7', line('return 42')), [0])
      const scope = outputLines(shell, "$code = 42; $ps = 'test'; " + line('Write-Output "$ps $code"'))
      assert.ok(scope.includes('test 42'))
      const multi = line("if ($true) {\r\n\tWrite-Output 'a\tb'\n}; echo two; # comment")
      assert.doesNotMatch(multi, /\p{Cc}/u)
      assert.deepEqual(outputLines(shell, multi).filter(Boolean), [marker + 'S', 'a\tb', 'two', marker + 'E0'])
      const partial = outputLines(shell, line("Write-Host -NoNewline 'hello'"))
      assert.deepEqual(partial.slice(0, 3), [marker + 'S', 'hello', marker + 'E0'])
      const failure = outputLines(shell, line("throw 'failure detail'"))
      assert.ok(failure.some(s => s.includes('failure detail')))
      assert.ok(failure.includes(marker + 'E1'))
      assert.deepEqual(run(shell, line('if (')), [1])
      assert.ok(outputLines(shell, line('Get-Location')).join('\n').includes(process.cwd()))
    })
  }

  test('cmd.exe reports whether the command failed', () => {
    const line = command => createPtyExecLine({ command, marker, shell: 'cmd.exe', isWindows: true })
    assert.deepEqual(run('cmd.exe', line('echo first & echo second')), [0])
    assert.deepEqual(run('cmd.exe', line('cmd /c exit 7')), [1])
    assert.deepEqual(run('cmd.exe', line('cmd /c exit -1')), [1])
    assert.deepEqual(run('cmd.exe', line('(exit /b 2)')), [1])
    const quoted = outputLines('cmd.exe', line('echo "hello')).map(s => s.trim()).filter(Boolean)
    assert.deepEqual(quoted, [marker + 'S', '"hello', marker + 'E0'])
    const partial = outputLines('cmd.exe', line('<nul set /p =hello'))
    assert.equal(partial[1].trim(), 'hello')
    assert.equal(partial[2], marker + 'E1')
    // A blank command must not leave the caller without a sentinel.
    assert.deepEqual(run('cmd.exe', line('   ')), [0])
  })

  test('cmd.exe keeps the marker outside conditionals and loops and preserves SET values', () => {
    const line = command => createPtyExecLine({ command, marker, shell: 'cmd.exe' })
    assert.deepEqual(run('cmd.exe', line('if 1==2 echo skipped')), [0])
    assert.deepEqual(run('cmd.exe', line('for %i in (a b) do @echo %i')), [0])
    for (const command of ['echo hello (world) & rem detail', 'if 1==1 echo hello (world)']) {
      const lines = outputLines('cmd.exe', line(command)).map(s => s.trim()).filter(Boolean)
      assert.deepEqual(lines, [marker + 'S', 'hello (world)', marker + 'E0'])
    }
    const output = execFileSync('cmd.exe', ['/d', '/q'], {
      input: line('set ET_TEST_VALUE=abc') + '\r\nset ET_TEST_VALUE\r\nexit\r\n',
      encoding: 'utf8'
    })
    assert.match(output, /ET_TEST_VALUE=abc\r?\n/)
  })

  test('cmd.exe keeps indirect exits inside the child shell', () => {
    for (const command of ['echo first & call exit /b 2', '>nul exit 1', 'ex^it /b 4', 'set NAME=%ET_EXIT_TEST%']) {
      const line = createPtyExecLine({ command, marker, shell: 'cmd.exe' })
      const output = execFileSync('cmd.exe', ['/d', '/q'], {
        input: line + '\r\necho ALIVE\r\nexit 0\r\n',
        env: { ...process.env, ET_EXIT_TEST: 'foo&exit 7' },
        encoding: 'utf8'
      })
      assert.deepEqual(output.split(/\r?\n/).map(createPtyExitMatcher(marker)).filter(code => code !== null), [1])
      assert.ok(output.includes('ALIVE'))
    }
  })

  test('cmd.exe keeps labels from consuming the end marker', () => {
    for (const command of ['echo ok & :: trailing comment', 'echo ok & :label']) {
      const line = createPtyExecLine({ command, marker, shell: 'cmd.exe' })
      const output = execFileSync('cmd.exe', ['/d', '/q'], {
        input: line + '\r\necho NEXT\r\nexit\r\n',
        encoding: 'utf8'
      })
      const lines = output.split(/\r?\n/)
      assert.ok(lines.some(line => line.trim() === 'ok'))
      assert.deepEqual(lines.map(createPtyExitMatcher(marker)).filter(code => code !== null), [0])
      assert.ok(output.includes('NEXT'))
    }
  })

  test('cmd.exe expands quoted environment values only in the child shell', () => {
    const value = 'one&echo SECOND&echo two'
    const line = createPtyExecLine({ command: 'if 1==1 echo "%ET_TEST_VALUE%"', marker, shell: 'cmd.exe' })
    const output = execFileSync('cmd.exe', ['/d', '/q'], {
      input: line + '\r\nexit\r\n',
      env: { ...process.env, ET_TEST_VALUE: value },
      encoding: 'utf8'
    })
    assert.ok(output.includes('"' + value + '"'))
    assert.doesNotMatch(output, /^SECOND\r?$/m)
  })

  test('a stale status from an earlier command is not reported', () => {
    // `cmd /c` parses the whole chain at once, so prefixing a failing command
    // leaves ERRORLEVEL set for the wrapper, exactly like a tab where the user
    // just ran something that failed. A successful `echo` must report 0.
    const withStale1 = (exe, line) => withPrefix(exe, 'cmd /c exit 1', line)
    assert.deepEqual(
      withStale1('cmd.exe', createPtyExecLine({ command: 'echo ok', marker, shell: 'cmd.exe', isWindows: true })),
      [0]
    )
    // An earlier native failure has no bearing on a successful cmdlet.
    assert.deepEqual(
      withStale1('powershell.exe', createPtyExecLine({ command: 'Write-Output ok', marker, shell: 'powershell.exe' })),
      [0]
    )
  })
})

// The POSIX branch existed before #4946 and must keep working unchanged; `sh -c`
// parses and runs it the same way an interactive shell does.
describe('pty exec wrapper on the real POSIX shell', { skip: !hasSh() }, () => {
  const marker = '__ET_EXEC_sh123__'
  let createPtyExecLine = null
  let createPtyExitMatcher = null

  before(async () => {
    ({ createPtyExecLine, createPtyExitMatcher } = await load())
  })

  function run (command) {
    const line = createPtyExecLine({ command, marker, shell: '/bin/sh' })
    let out
    try {
      out = execFileSync('sh', ['-c', line], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      out = (e.stdout || '') + (e.stderr || '')
    }
    const read = createPtyExitMatcher(marker)
    return out.split(/\r?\n/).map(read).filter(code => code !== null)
  }

  test('reports the exit status of one command and of several', () => {
    assert.deepEqual(run('echo first'), [0])
    assert.deepEqual(run('echo a; echo b'), [0])
    assert.deepEqual(run('echo a; false'), [1])
    assert.deepEqual(run('sh -c "exit 7"'), [7])
  })

  test('a blank command still emits both sentinels', () => {
    assert.deepEqual(run('   '), [0])
  })
})
