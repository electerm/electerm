const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const expectedPowerShellCd = require('./powershell-cd-expected')

global.window = global.window || {}
global.window.store = { triggerResize: () => {} }
global.window.initFolder = ''

const loadModule = () => import('../../client/components/terminal/startup-queue.js')

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

const makeAddon = ({ holdInitialData = false, autoEndSuppression = true } = {}) => {
  const sent = []
  const addon = {
    sent,
    disposed: false,
    outputSuppressed: false,
    pendingInitialData: null,
    _sendData: (d) => sent.push(d),
    onInitialData: (cb) => {
      if (holdInitialData) {
        addon.pendingInitialData = cb
        return
      }
      cb()
    },
    startOutputSuppression: (timeout, onEnd) => {
      addon.outputSuppressed = true
      addon.endSuppression = () => {
        addon.outputSuppressed = false
        if (onEnd) {
          // autoEndSuppression simulates the shell confirming via OSC 633
          onEnd(true)
        }
      }
      if (autoEndSuppression) {
        setTimeout(() => addon.endSuppression(), 0)
      }
    },
    stopOutputSuppression: () => {
      addon.outputSuppressed = false
    },
    waitForOutputIdle: () => Promise.resolve(true)
  }
  return addon
}

const makeHost = (addon, { runScripts = [], config = {}, sftpPathFollowSsh = false, isSsh = false } = {}) => {
  return {
    attachAddon: addon,
    cmdAddon: null,
    onClose: false,
    pid: 'pid-1',
    props: {
      tab: { runScripts },
      config: { execMac: '/bin/zsh', execLinux: '/bin/bash', ...config },
      sftpPathFollowSsh
    },
    isSsh: () => isSsh,
    isLocal: () => !isSsh
  }
}

const makeQueue = async (options) => {
  const { StartupQueue } = await loadModule()
  const addon = makeAddon(options)
  const host = makeHost(addon, options)
  const queue = new StartupQueue(host)
  // These tests are about what gets typed and in which order; the "wait until
  // the shell has drawn a prompt" gate has its own spec
  // (startup-queue-injection.spec.js), with a clock to test against.
  queue.waitForFirstPrompt = () => Promise.resolve(true)
  return { queue, addon, host }
}

describe('startup queue', () => {
  test('skips each invalid Expect and still runs the surrounding commands and valid Expect steps', async () => {
    const { queue, addon } = await makeQueue({
      isSsh: true,
      runScripts: [
        { script: 'first' },
        { type: 'expect', prompt: '', response: 'private' },
        { script: 'login' },
        { type: 'expect', prompt: 'One', response: 'a' },
        { type: 'expect', prompt: 'private', response: '' },
        { type: 'expect', prompt: 'Two', response: 'b' },
        { script: 'last' }
      ]
    })
    const warnings = []
    queue.warn = text => warnings.push(text)
    queue.hasStartupPrompt = async () => true
    let line
    addon.matchesExpectPrompt = prompt => line === prompt
    addon._sendData = data => {
      addon.sent.push(data)
      line = { 'login\r': 'One', 'a\r': 'Two', 'b\r': 'shell' }[data]
      if (line) {
        queue.onExpectOutput(addon, line.length)
        queue.onOutputParsed(addon)
      }
    }
    queue.runInitScript()
    await tick()
    assert.deepEqual(addon.sent, ['first\r', 'login\r', 'a\r', 'b\r', 'last\r'])
    assert.deepEqual(warnings, [
      'Skipped startup Expect step 2. Check its prompt and response.',
      'Skipped startup Expect step 5. Check its prompt and response.'
    ])
    queue.dispose()
  })

  test('a prompt timeout warns once and stops subsequent commands', async () => {
    const { queue, addon } = await makeQueue({
      isSsh: true,
      runScripts: [
        { script: 'login' },
        { type: 'expect', prompt: 'private', response: 'private' },
        { script: 'last' }
      ]
    })
    const warnings = []
    queue.warn = text => warnings.push(text)
    queue.expectTimeoutMs = 1
    queue.runInitScript()
    await tick()
    assert.deepEqual(addon.sent, ['login\r'])
    assert.deepEqual(warnings, ['Startup Expect timed out. Remaining startup steps were stopped.'])
    queue.dispose()
  })

  test('restores a saved directory in local pwsh on a non-Windows host', async () => {
    const { queue, addon, host } = await makeQueue({
      config: { restoreTerminalSessionOnReload: true }
    })
    const cwd = '/tmp/O’Brien [資料]'
    host.localShell = '/usr/bin/pwsh'
    host.props.tab._reloadState = { cwd }
    queue.runInitScript()
    await tick()
    assert.equal(addon.sent.at(-1), expectedPowerShellCd(cwd) + '\r')
    queue.dispose()
  })

  test('runs every script once, in order', async () => {
    const { queue, addon } = await makeQueue({
      runScripts: [
        { script: 'one', delay: 0 },
        { script: 'two', delay: 0 },
        { script: 'three', delay: 0 }
      ]
    })

    queue.runInitScript()
    await tick()

    assert.deepEqual(addon.sent, ['one\r', 'two\r', 'three\r'])
  })

  test('a new generation replaces the pending one instead of mixing', async () => {
    const { queue, addon, host } = await makeQueue()
    // Hold every settle until `hold` is cleared, so the loop stays parked
    // inside item 1 while the queue is rebuilt underneath it.
    let hold = true
    const pending = []
    addon.waitForOutputIdle = () => hold
      ? new Promise(resolve => pending.push(resolve))
      : Promise.resolve(true)
    const unhold = () => {
      hold = false
      pending.splice(0).forEach(resolve => resolve(true))
    }

    host.props.tab.runScripts = [{ script: 'old-1', delay: 0 }, { script: 'old-2', delay: 0 }]
    queue.runInitScript()
    await tick(5)
    assert.deepEqual(addon.sent, ['old-1\r'])

    // reconnect / rebuild: the stale item must never be typed
    host.props.tab.runScripts = [{ script: 'new-1', delay: 0 }, { script: 'new-2', delay: 0 }]
    queue.runInitScript()

    unhold()
    await tick(30)

    assert.deepEqual(addon.sent, ['old-1\r', 'new-1\r', 'new-2\r'])
  })

  test('shell integration is injected before the scripts and only once', async () => {
    const { queue, addon } = await makeQueue({
      sftpPathFollowSsh: true,
      runScripts: [{ script: 'ls', delay: 0 }]
    })

    queue.runInitScript()
    await tick()

    assert.equal(addon.sent.length, 2)
    assert.match(addon.sent[0], /ELECTERM_SHELL_INTEGRATION/)
    assert.equal(addon.sent[1], 'ls\r')
    assert.equal(queue.shellInjected, true)

    // a second request is a no-op
    addon.sent.length = 0
    queue.enqueueShellIntegration(true)
    await tick()
    assert.deepEqual(addon.sent, ['\r'])
  })

  test('scripts still run when the injection never gets initial data', async () => {
    const { queue, addon } = await makeQueue({
      sftpPathFollowSsh: true,
      holdInitialData: true,
      runScripts: [{ script: 'ls', delay: 0 }]
    })

    queue.runInitScript()
    await tick()

    // nothing typed yet: the injection is waiting for the first output
    assert.deepEqual(addon.sent, [])

    // simulate the connection dying
    addon.disposed = true
    addon.pendingInitialData && addon.pendingInitialData()
    await tick()

    assert.deepEqual(addon.sent, ['ls\r'])
  })

  test('never injects into telnet or serial, even with every setting on', async () => {
    // Issue #4610: those are byte pipes to whatever is on the other end (a
    // Huawei VRP switch, a console server, a UART). Nothing can be probed
    // there, so injecting only types a Bourne script into a CLI that cannot
    // run it - the echo pollutes the scrollback and freezes the screen.
    for (const kind of ['telnet', 'serial']) {
      const { StartupQueue } = await loadModule()
      const addon = makeAddon({})
      const host = makeHost(addon, {
        sftpPathFollowSsh: true,
        config: {
          showCmdSuggestions: true,
          restoreTerminalSessionOnReload: true
        },
        runScripts: [{ script: 'ls', delay: 0 }]
      })
      host.isSsh = () => false
      host.isLocal = () => false
      host.isTelnet = () => kind === 'telnet'
      host.isSerial = () => kind === 'serial'
      host.isShellTerminal = () => true

      const queue = new StartupQueue(host)
      assert.equal(queue.canInjectShellIntegration(), false, kind)
      queue.runInitScript()
      await tick()

      assert.deepEqual(addon.sent, ['ls\r'], kind)
    }
  })

  test('does not guess a shell when the probe answers nothing shell-like', async () => {
    const { StartupQueue } = await loadModule()
    const addon = makeAddon({})
    const host = makeHost(addon, {
      isSsh: true,
      sftpPathFollowSsh: true,
      runScripts: [{ script: 'ls', delay: 0 }]
    })
    // What detectRemoteShell returns for a device that rejects the probe.
    const queue = new StartupQueue(host, {
      detectRemoteShell: () => Promise.resolve('')
    })

    queue.runInitScript()
    await tick()

    assert.deepEqual(addon.sent, ['ls\r'])
    assert.equal(queue.shellInjected, false)
  })

  test('dispose stops a pending queue', async () => {
    const { queue, addon } = await makeQueue({
      runScripts: [{ script: 'one', delay: 0 }, { script: 'two', delay: 0 }]
    })
    let release = null
    addon.waitForOutputIdle = () => new Promise(resolve => {
      release = resolve
    })
    queue.runInitScript()

    await tick(5)
    assert.deepEqual(addon.sent, ['one\r'])

    queue.dispose()
    release(true)
    await tick(30)

    // 'two' must never be typed after dispose
    assert.deepEqual(addon.sent, ['one\r'])
    assert.equal(queue.running, false)
  })
})
