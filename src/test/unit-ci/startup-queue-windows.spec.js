const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const expectedPowerShellCd = require('./powershell-cd-expected')

global.window = {
  et: { isWin: true, isMac: false },
  store: { triggerResize: () => {} },
  initFolder: ''
}

const loadCommands = () => import('../../client/components/terminal/ssh-reload-state.js')

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

// Confirm any typed shell integration immediately so the queue can proceed
// to the startup directory command.
const makeAddon = (sent) => ({
  sent,
  disposed: false,
  outputSuppressed: false,
  _sendData: data => sent.push(data),
  getLastOutputTime: () => Date.now(),
  onInitialData: cb => cb(),
  startOutputSuppression: (timeout, onEnd) => {
    if (onEnd) {
      // the stub completes every wait immediately: the shell confirms (OSC 633)
      onEnd(true)
    }
  },
  stopOutputSuppression: () => {},
  waitForOutputIdle: () => Promise.resolve(true)
})

const runQueue = async ({
  shell,
  resolvedShell,
  cwd,
  localStart,
  reloadCwd,
  remote = false,
  localShell,
  args,
  tab: tabOverrides
}) => {
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.js')
  const sent = []
  const local = !remote
  // `cwd` is the far side's directory on a remote tab and the local one on a
  // local tab; a local tab only carries the remote field when a test asks for
  // it explicitly through `tab`, which is how "ignore it" is proven.
  const tab = {
    type: local ? 'local' : 'ssh',
    startDirectory: local ? undefined : cwd,
    startDirectoryLocal: local ? localStart ?? cwd : localStart,
    _reloadState: { cwd: reloadCwd },
    ...tabOverrides
  }
  const host = {
    attachAddon: makeAddon(sent),
    localShell,
    props: {
      tab,
      config: {
        execWindows: shell,
        execWindowsArgs: args || [],
        restoreTerminalSessionOnReload: !!reloadCwd
      }
    },
    isLocal: () => local,
    isSsh: () => remote
  }
  const queue = new StartupQueue(host)
  // The stub addon never emits anything, so the "is the shell listening yet?"
  // gate would hold the queue for its full timeout; what it guarantees is
  // covered in startup-queue-injection.spec.js.
  queue.waitForFirstPrompt = () => Promise.resolve(true)
  queue.runInitScript(resolvedShell)
  await tick()
  queue.dispose()
  return sent
}

const startupCommand = async (options) => {
  const sent = await runQueue(options)
  assert.ok(sent.length > 0, 'a startup directory command was typed')
  return sent[sent.length - 1]
}

describe('Windows startup directory', () => {
  test('uses PowerShell literal paths for the default Windows shell', async () => {
    assert.equal(
      await startupCommand({ shell: 'System32/WindowsPowerShell/v1.0/powershell.exe', cwd: 'C:\\work folder' }),
      expectedPowerShellCd('C:\\work folder') + '\r'
    )
  })

  test('encodes a captured reload directory for pwsh', async () => {
    const reloadCwd = "D:\\[work]\\it's O’Brien $data`"
    assert.equal(
      await startupCommand({ shell: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', cwd: 'C:\\start', reloadCwd }),
      expectedPowerShellCd(reloadCwd) + '\r'
    )
  })

  test('recognizes PowerShell executable names without changing CMD commands', async () => {
    const { createWindowsCdCommand } = await loadCommands()
    for (const shell of ['powershell', 'POWERSHELL.EXE', 'pwsh', 'pwsh.exe']) {
      assert.equal(createWindowsCdCommand('D:\\work', shell), expectedPowerShellCd('D:\\work'))
    }
    for (const shell of ['cmd.exe', 'C:\\Windows\\System32\\cmd.exe']) {
      assert.equal(createWindowsCdCommand('D:\\work', shell), 'cd /d "D:\\work"')
    }
  })

  test('tolerates a quoted or padded PowerShell executable path', async () => {
    const { createWindowsCdCommand } = await loadCommands()
    for (const shell of [
      '  pwsh.exe  ',
      '"C:\\Program Files\\PowerShell\\7\\pwsh.exe"',
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
    ]) {
      assert.equal(
        createWindowsCdCommand('D:\\work', shell),
        expectedPowerShellCd('D:\\work'),
        `for ${JSON.stringify(shell)}`
      )
    }
  })

  test('uses the active Git Bash shell for a saved working directory', async () => {
    assert.equal(
      await startupCommand({ shell: 'cmd.exe', resolvedShell: 'bash.exe', reloadCwd: 'D:\\work folder' }),
      "cd -- 'D:/work folder'\r"
    )
  })

  test('restores WSL paths with punctuation through either Windows launcher', async () => {
    for (const shell of ['wsl.exe', 'C:\\Windows\\System32\\bash.exe']) {
      for (const name of ['R&D', 'C#', 'foo (1)', '[a]+b=c,@', 'work;~']) {
        assert.equal(
          await startupCommand({ shell, reloadCwd: `D:\\${name}` }),
          `cd -- '/mnt/d/${name}'\r`
        )
      }
    }
  })

  test('keeps CMD drive switching in the startup queue', async () => {
    assert.equal(
      await startupCommand({ shell: 'System32/cmd.exe', cwd: 'D:\\work folder' }),
      'cd /d "D:\\work folder"\r'
    )
  })

  test('uses the live session shell when a bookmark overrides the global shell', async () => {
    assert.equal(
      await startupCommand({ shell: 'powershell.exe', resolvedShell: 'cmd.exe', cwd: 'D:\\work' }),
      'cd /d "D:\\work"\r'
    )
    assert.equal(
      await startupCommand({ shell: 'cmd.exe', resolvedShell: 'pwsh.exe', cwd: 'D:\\work' }),
      expectedPowerShellCd('D:\\work') + '\r'
    )
  })

  test('honors the CLI initial directory with the default PowerShell', async () => {
    window.initFolder = 'C:\\initial directory'
    try {
      assert.equal(
        await startupCommand({ shell: 'powershell.exe' }),
        expectedPowerShellCd('C:\\initial directory') + '\r'
      )
    } finally {
      window.initFolder = ''
    }
  })

  test('keeps remote POSIX directory quoting on a Windows client', async () => {
    assert.equal(
      await startupCommand({ shell: 'powershell.exe', cwd: '/srv/work folder', remote: true }),
      "cd -- '/srv/work folder'\r"
    )
  })

  test('rejects empty and control-character paths for both Windows shells', async () => {
    const { createWindowsCdCommand } = await loadCommands()
    for (const shell of ['powershell.exe', 'cmd.exe']) {
      for (const cwd of ['', 'C:\\bad\npath', 'C:\\bad\rpath', 'C:\\bad\0path']) {
        assert.equal(createWindowsCdCommand(cwd, shell), '')
      }
    }
  })

  // A quick-connect link / CLI --opts can set startDirectory. The sanitizer
  // rejects control characters, and the queue must not then fall back to
  // typing the raw value - balanced quotes plus a newline would run a second
  // command in the freshly opened shell.
  test('types no directory command when the start directory is unusable', async () => {
    const cdRe = /Set-Location|cd \/d/
    for (const cwd of ['C:\\ok"\ncalc\n"', 'C:\\bad\npath', 'C:\\bad\rpath']) {
      const sent = await runQueue({ shell: 'pwsh.exe', cwd })
      assert.deepEqual(
        sent.filter(d => cdRe.test(d)),
        [],
        `no command for ${JSON.stringify(cwd)}`
      )
    }
  })

  // #4737: the integration is a spawn argument now (`-NoExit -Command <script>`,
  // see powershell-spawn-integration.spec.js), so nothing of it is typed - the
  // typed form is what used to end up on screen.
  test('does not type the shell integration into local PowerShell', async () => {
    const sent = await runQueue({ shell: 'pwsh.exe', cwd: 'D:\\work' })
    assert.deepEqual(sent, [expectedPowerShellCd('D:\\work') + '\r'])
  })

  test('PowerShell on legacy Windows waits for a prompt without injecting a hook', async () => {
    const { StartupQueue } = await import('../../client/components/terminal/startup-queue.js')
    for (const args of [[], ['-File', 'C:\\setup.ps1']]) {
      const sent = []
      const queue = new StartupQueue({
        attachAddon: makeAddon(sent),
        sessionEndpoint: { supportsShellIntegration: false },
        props: {
          tab: { type: 'local', startDirectoryLocal: 'D:\\work' },
          config: { execWindows: 'powershell.exe', execWindowsArgs: args, showCmdSuggestions: true }
        }
      })
      let ready
      queue.waitForFirstPrompt = () => new Promise(resolve => { ready = resolve })
      queue.runInitScript()
      assert.equal(queue.canInjectShellIntegration(), false)
      assert.deepEqual(sent, [])
      ready(true)
      await tick()
      assert.deepEqual(sent, [expectedPowerShellCd('D:\\work') + '\r'])
      assert.equal(queue.shellInjected, false)
      queue.dispose()
    }
  })

  // On supported consoles the renderer handles integration when the user's
  // own arguments prevent injection at spawn. The directory goes first now:
  // restoring it must not wait for the integration handshake.
  test('still types it when the user arguments own execution', async () => {
    const sent = await runQueue({
      shell: 'pwsh.exe',
      cwd: 'D:\\work',
      args: ['-NoProfile', '-File', 'C:\\setup.ps1']
    })
    assert.equal(sent.length, 2)
    assert.equal(sent[0], expectedPowerShellCd('D:\\work') + '\r')
    assert.match(sent[1], /ELECTERM_SHELL_INTEGRATION/)
  })

  // cmd cannot report a cwd from its prompt: injecting the PowerShell script
  // there would only print a parse error into the user's terminal.
  test('leaves cmd alone', async () => {
    const sent = await runQueue({ shell: 'cmd.exe', cwd: 'D:\\work' })
    assert.deepEqual(sent, ['cd /d "D:\\work"\r'])
  })

  // `startDirectory` is the far side's directory. A local tab must never move
  // the user's own shell there, even when a bookmark still carries the value
  // (an ssh bookmark switched to local keeps it in the saved object).
  test('ignores the remote start directory on a local tab', async () => {
    const sent = await runQueue({
      shell: 'cmd.exe',
      tab: { startDirectory: 'D:\\remote' }
    })
    assert.deepEqual(sent, [])
  })

  test('moves to the local start directory on a local tab', async () => {
    const sent = await runQueue({
      shell: 'cmd.exe',
      localStart: 'D:\\local',
      tab: { startDirectory: 'D:\\remote' }
    })
    assert.deepEqual(sent, ['cd /d "D:\\local"\r'])
  })
})
