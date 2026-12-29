const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const expectedPowerShellCd = require('./powershell-cd-expected')

global.window = {
  et: { isWin: true, isMac: false },
  store: { triggerResize: () => {} },
  initFolder: ''
}

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

const loadQueue = () => import('../../client/components/terminal/startup-queue.js')

// A stub of the attach addon with the three pieces the injection uses: the
// idleness clock (`getLastOutputTime`, updated even while output is hidden),
// the suppression switch, and the data channel. `feed()` simulates the shell
// writing something.
const makeAddon = () => {
  const addon = {
    disposed: false,
    outputSuppressed: false,
    lastOutput: Date.now(),
    sent: [],
    stoppedWith: [],
    onEnd: null,
    getLastOutputTime: () => addon.lastOutput,
    feed: () => {
      addon.lastOutput = Date.now()
    },
    _sendData: data => addon.sent.push(data),
    onInitialData: cb => setTimeout(cb, 0),
    startOutputSuppression: (timeout, onEnd, discardOnTimeout) => {
      addon.outputSuppressed = true
      addon.onEnd = onEnd
      addon.discardOnTimeout = discardOnTimeout
      addon.timeout = timeout
    },
    stopOutputSuppression: (discard = true, confirmed = false) => {
      if (!addon.outputSuppressed) {
        return
      }
      addon.outputSuppressed = false
      addon.stoppedWith.push(discard)
      const cb = addon.onEnd
      addon.onEnd = null
      cb?.(confirmed)
    },
    waitForOutputIdle: () => Promise.resolve(true)
  }
  return addon
}

const makeQueue = async (addon, { setup, remote = false, localStart = '' } = {}) => {
  const { StartupQueue } = await loadQueue()
  const host = {
    attachAddon: addon,
    localShell: 'powershell.exe',
    props: {
      tab: remote
        ? { type: 'ssh' }
        : { type: 'local', startDirectoryLocal: localStart },
      // A remote probe needs something to ask for the integration.
      config: { execWindows: 'powershell.exe', showCmdSuggestions: remote }
    },
    isLocal: () => !remote,
    isSsh: () => remote
  }
  const queue = new StartupQueue(host, {
    detectRemoteShell: () => Promise.resolve('bash')
  })
  if (setup) {
    setup(queue)
  }
  queue.runInitScript('powershell.exe')
  return queue
}

// #4737: on Windows local PowerShell the integration is a spawn argument
// (`-NoExit -Command <script>`, see powershell-spawn-integration.spec.js), so
// the queue has nothing to type - the typed form is what used to end up on
// screen. What it still owns is the *wait*: nothing queued behind it may be
// typed into a shell that is still booting.
describe('local PowerShell startup', () => {
  test('a WinPTY prompt in the first clock tick releases startup scripts', async t => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, {
      setup: q => {
        q.term.sessionEndpoint = { supportsShellIntegration: false }
        q.term.props.tab.runScripts = [{ script: 'echo ready' }]
        q.promptReadyQuietMs = 100
      }
    })
    t.after(() => queue.dispose())
    assert.deepEqual(addon.sent, [])
    // The only prompt arrived before Date.now() advanced past addon creation.
    addon.hasReceivedInitialData = true
    await t.waitFor(() => assert.deepEqual(addon.sent, ['echo ready\r']), { timeout: 1500 })
    assert.equal(queue.shellInjected, false)
  })

  test('a pending WinPTY startup command belongs to its original connection', async t => {
    const first = makeAddon()
    const queue = await makeQueue(first, {
      setup: q => {
        q.term.sessionEndpoint = { supportsShellIntegration: false }
        q.term.props.tab.runScripts = [{ script: 'echo old' }]
      }
    })
    t.after(() => queue.dispose())
    const next = makeAddon()
    first.disposed = true
    queue.term.attachAddon = next
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(next.sent, [])

    queue.term.props.tab.runScripts = [{ script: 'echo new' }]
    queue.runInitScript()
    next.hasReceivedInitialData = true
    await t.waitFor(() => assert.deepEqual(next.sent, ['echo new\r']))
  })

  test('never types the script, and opens no suppression window', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon)
    await tick(50)
    addon.feed()
    await tick(queue.promptReadyQuietMs + 250)
    assert.deepEqual(addon.sent, [], 'the pty was spawned with the integration')
    assert.deepEqual(addon.stoppedWith, [], 'nothing to hide, so nothing was hidden')
    assert.equal(queue.shellInjected, true, 'the shell reports its cwd by itself')
    queue.dispose()
  })

  test('holds the start directory command until the shell has a prompt', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, { localStart: 'D:\\work' })
    await tick(50)
    assert.deepEqual(addon.sent, [], 'no keystroke into a shell that is still booting')

    // conpty's own init sequences are not a prompt: they arrive before it.
    addon.feed()
    await tick(100)
    assert.deepEqual(addon.sent, [], 'the pty talking is not the shell listening')

    // ... the prompt, and then silence.
    addon.feed()
    await tick(queue.promptReadyQuietMs + 250)
    assert.deepEqual(addon.sent, [expectedPowerShellCd('D:\\work') + '\r'])
    queue.dispose()
  })

  test('never types the script into a shell that never settles', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, {
      localStart: 'D:\\work',
      setup: q => {
        q.promptReadyTimeoutMs = 300
        q.promptReadyQuietMs = 100
      }
    })
    // A shell that never stops talking (a flooding MOTD, a loop in a profile).
    const flood = setInterval(() => addon.feed(), 50)
    await tick(700)
    clearInterval(flood)
    // The start directory is still sent - it is one short line, and dropping it
    // would lose a session restore - but nothing of the injection itself.
    assert.deepEqual(
      addon.sent.filter(data => /ELECTERM_SHELL_INTEGRATION/.test(data)),
      []
    )
    queue.dispose()
  })

  // A reconnect spawns a fresh pty, so "already injected" belongs to the old
  // one: the new shell has to be waited for again, or the start directory is
  // typed into a booting console.
  test('starts over on a new connection', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, { localStart: 'D:\\work' })
    await tick(50)
    addon.feed()
    await tick(queue.promptReadyQuietMs + 250)
    assert.equal(addon.sent.length, 1)

    addon.sent.length = 0
    queue.shellInjected = true
    queue.runInitScript('powershell.exe')
    await tick(50)
    assert.deepEqual(addon.sent, [], 'the new pty is waited for as well')

    addon.feed()
    await tick(queue.promptReadyQuietMs + 250)
    assert.equal(addon.sent.length, 1)
    queue.dispose()
  })
})

// A remote shell can not be spawned by us, so the script is still typed there -
// and the window that hides its echo still has to behave: nothing before the
// prompt, and on giving up the buffered echo is discarded, never flushed.
describe('remote shell integration window', () => {
  const idleSshQueue = async (t) => {
    const { StartupQueue } = await loadQueue()
    const addon = makeAddon()
    addon.hasReceivedInitialData = true
    addon.lastOutput = Date.now() - 2000
    addon.onInitialData = cb => cb()
    const queue = new StartupQueue({
      attachAddon: addon,
      props: { tab: { type: 'ssh' }, config: {}, sftpPathFollowSsh: true }
    }, { detectRemoteShell: async () => 'bash' })
    t.after(() => queue.dispose())
    queue.promptReadyTimeoutMs = 500
    return { queue, addon }
  }

  test('enabling SFTP follow at an idle SSH prompt requests the cwd without another output chunk', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.ok(addon.sent.length))
    assert.match(addon.sent[0], /ELECTERM_SHELL_INTEGRATION/)
    addon.stopOutputSuppression(true, true) // Simulate the shell confirming integration.
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, true)
    assert.deepEqual(addon.sent.slice(1), ['\r'], 'request a fresh cwd from the prompt')
  })

  // The addon's backstop timer ends the suppression window even when no OSC
  // 633 ever arrived (the script never ran: wrong shell, silent eval failure).
  // That must not count as success - a stale "injected" flag makes every later
  // SFTP-follow toggle skip the retry, and the file manager never follows.
  test('a backstop timeout without OSC 633 stays retryable', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.ok(addon.sent.length))
    addon.stopOutputSuppression(true, false) // backstop fired, no confirmation
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, false, 'no confirmation, so not marked as injected')
    assert.deepEqual(addon.sent.slice(1), [], 'no fresh-prompt Enter for a failed injection')

    // Toggling SFTP follow again retries instead of reading the stale flag.
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.equal(addon.sent.length, 2))
    assert.match(addon.sent[1], /ELECTERM_SHELL_INTEGRATION/)
    addon.stopOutputSuppression(true, true) // this time the shell confirms
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, true)
  })

  // Failure recovery writes no keys: a stray Enter used to land in whatever
  // owned the terminal (a password / MFA prompt the window had swallowed, a
  // full-screen program) and submit an empty password or drive the program.
  test('giving up sends no Enter, even at an empty-looking line', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    addon._lineHasUnsubmittedInput = () => false
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.ok(addon.sent.length))
    addon.feed() // the echo arrives, but no OSC 633 ever confirms
    await tick(2700) // the remote quiet window expires -> give up
    assert.equal(queue.shellInjected, false)
    assert.deepEqual(addon.sent.slice(1), [], 'failure recovery writes no keys')
  })

  test('a detected password prompt blocks the fresh-prompt Enter', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.ok(addon.sent.length))
    addon._passwordPromptDetected = true
    addon.stopOutputSuppression(true, true) // the shell confirmed before sudo asked
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, true)
    assert.deepEqual(addon.sent.slice(1), [], 'no Enter into a password prompt')
  })

  test('authentication before the injection write preserves its place ahead of startup scripts', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    queue.term.props.tab.runScripts = [{ script: 'echo ready' }]
    let release
    queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
    queue.runInitScript()
    await t.waitFor(() => assert.ok(release))
    addon._passwordPromptDetected = true
    queue.pauseForPassword(addon)
    release(true)
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(addon.sent, [])
    assert.deepEqual(queue.queue.map(item => item.type), ['shell_integration', 'delayed_script'])

    addon._passwordPromptDetected = false
    queue.waitForFirstPrompt = async () => true
    queue.onShellPrompt()
    await t.waitFor(() => assert.equal(addon.sent.length, 1))
    assert.match(addon.sent[0], /ELECTERM_SHELL_INTEGRATION/)
    addon.stopOutputSuppression(true, true)
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, true)
    assert.deepEqual(addon.sent.slice(1), ['echo ready\r'])
  })

  for (const [challenge, response] of [
    ['Password:', 'keyboard'],
    ['Password:', 'trigger'],
    ['Username:', 'keyboard'],
    ['Verification code:', 'trigger']
  ]) {
    test(`integration interrupted by ${challenge} retries after the ${response} response and shell prompt`, async (t) => {
      const { StartupQueue } = await loadQueue()
      const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
      const { createTriggerManager } = await import('../../client/components/terminal/automation/index.js')
      global.document = { hidden: true }
      const written = []
      const term = { write (data, done) { written.push(data); done?.() } }
      const sent = []
      const addon = new AttachAddon(term, { readyState: 1, send: data => sent.push(data) })
      await addon._initBase()
      const host = {
        attachAddon: addon,
        notifyOnData: () => {},
        props: {
          tab: { type: 'ssh', runScripts: [{ script: 'echo ready' }] },
          config: { showCmdSuggestions: true }
        }
      }
      const queue = new StartupQueue(host, { detectRemoteShell: async () => 'bash' })
      term.parent = host
      host.startupQueue = queue
      t.after(() => { queue.dispose(); addon.dispose() })
      queue.waitForFirstPrompt = async () => true
      addon.waitForOutputIdle = async () => true
      if (response === 'trigger') {
        const manager = createTriggerManager({
          attachAddon: addon,
          send: payload => addon._sendData(payload),
          getTriggers: () => [{
            id: 'login',
            match: { type: 'text', value: challenge },
            action: { type: 'send', value: 'test-response' },
            sendEnter: true
          }]
        })
        t.after(() => manager.dispose())
      }
      addon.writeToTerminal('shell$ ')
      queue.runInitScript()
      await t.waitFor(() => assert.equal(sent.length, 1))
      const taps = []
      addon.addDataTap(data => taps.push(data))
      addon.writeToTerminal('hidden script echo\r\n' + challenge.slice(0, -3))
      addon.writeToTerminal(challenge.slice(-3) + ' ')
      assert.equal(addon.outputSuppressed, false)
      assert.ok(written.join('').includes(challenge))
      assert.deepEqual(taps, [challenge + ' '])
      await t.waitFor(() => assert.equal(queue.running, false))
      if (response === 'keyboard') {
        queue.onShellPrompt()
        assert.equal(sent.length, 1)
        addon.sendToServer('test-response')
        addon.sendToServer('\r')
      }
      assert.equal(addon._passwordPromptDetected, false)
      assert.equal(queue.pausedForPassword, addon)
      const responses = response === 'trigger' ? ['test-response\r'] : ['test-response', '\r']
      await tick()
      assert.deepEqual(sent.slice(1), responses)
      queue.onShellPrompt()
      await t.waitFor(() => assert.equal(sent.length, 2 + responses.length))
      assert.equal(sent.at(-1), sent[0], 'retry the integration before the bookmark command')
      addon.writeToTerminal('\x1b]633;P;Cwd=/home/user\x07')
      await t.waitFor(() => assert.equal(queue.running, false))
      assert.equal(queue.shellInjected, true)
      assert.deepEqual(sent.slice(1), [...responses, sent[0], 'echo ready\r'])
    })
  }

  // A reconnect replaces the addon; a late confirmation from the old one says
  // nothing about the new pty and must not mark it injected (which would skip
  // the injection the new connection still needs) or type into it.
  test('a late confirmation from a replaced addon does not mark the new connection', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.ok(addon.sent.length))
    const fresh = makeAddon()
    fresh.hasReceivedInitialData = true
    queue.term.attachAddon = fresh // reconnect: a new pty takes over
    addon.stopOutputSuppression(true, true) // the OLD connection finally confirms
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.shellInjected, false, 'the new pty has not been injected')
    assert.deepEqual(fresh.sent, [], 'no keystroke into the new connection')
  })

  test('enabling SFTP follow leaves pending SSH input untouched', async (t) => {
    const { queue, addon } = await idleSshQueue(t)
    addon._lineHasUnsubmittedInput = () => true
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(addon.sent, [])
    assert.equal(queue.shellInjected, false)
  })

  test('types nothing until the shell has drawn a prompt', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, { remote: true })
    await tick(50)
    assert.deepEqual(addon.sent, [], 'no keystroke into a shell that is still booting')
    assert.equal(addon.outputSuppressed, false, 'nothing to hide yet, so nothing is hidden')

    // The login banner is not the prompt.
    addon.feed()
    await tick(200)
    assert.deepEqual(addon.sent, [], 'a trickling banner is not a prompt')

    // ... the prompt, and then a quiet long enough for a network round trip.
    addon.feed()
    await tick(1500 + 300)
    assert.equal(addon.sent.length, 1, 'the script is typed at the prompt')
    assert.match(addon.sent[0], /ELECTERM_SHELL_INTEGRATION/)
    assert.equal(addon.outputSuppressed, true, 'and hidden while it echoes')
    queue.dispose()
  })

  test('skips the injection when the shell never settles', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, {
      remote: true,
      setup: q => {
        q.promptReadyTimeoutMs = 300
        q.promptReadyQuietMs = 100
      }
    })
    const flood = setInterval(() => addon.feed(), 50)
    await tick(700)
    clearInterval(flood)
    assert.deepEqual(addon.sent, [], 'never typed into a shell that never settles')
    assert.equal(queue.shellInjected, false)
    assert.deepEqual(addon.stoppedWith, [], 'no window was ever opened')
    queue.dispose()
  })

  test('keeps hiding while the shell is silent, and never flushes the echo', async () => {
    const addon = makeAddon()
    const queue = await makeQueue(addon, { remote: true })
    await tick(40)
    addon.feed()
    await tick(1500 + 300)
    assert.equal(addon.sent.length, 1)

    // The echo arrives but the prompt never confirms OSC 633 (a profile that
    // replaced `prompt` afterwards), so the window must end without writing
    // anything back to the screen.
    addon.feed()
    await tick(2700)
    assert.equal(addon.outputSuppressed, false, 'gave up on a silent shell')
    assert.deepEqual(addon.stoppedWith, [true], 'buffered echo is discarded, not flushed')
    assert.equal(queue.shellInjected, false, 'no confirmation, so not marked as injected')
    queue.dispose()
  })
})
