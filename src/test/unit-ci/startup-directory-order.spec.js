const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = {
  et: { isWin: false, isMac: true },
  store: { triggerResize: () => {} },
  initFolder: ''
}

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

const loadQueue = () => import('../../client/components/terminal/startup-queue.js')

const makeAddon = (overrides = {}) => {
  const sent = []
  const addon = {
    sent,
    disposed: false,
    outputSuppressed: false,
    hasReceivedInitialData: true,
    _passwordPromptDetected: false,
    _sendData: (data, startupWrite = false) => sent.push(data),
    onInitialData: cb => cb(),
    getLastOutputTime: () => Date.now() - 1000,
    startOutputSuppression: (timeout, onEnd) => {
      addon.outputSuppressed = true
      setTimeout(() => {
        addon.outputSuppressed = false
        onEnd?.(true)
      }, 0)
    },
    stopOutputSuppression: () => {
      addon.outputSuppressed = false
    },
    waitForOutputIdle: () => Promise.resolve(true),
    _lineHasUnsubmittedInput: () => false,
    ...overrides
  }
  return addon
}

const makeHost = (addon, { tab = {}, config = {}, isSsh = true } = {}) => ({
  attachAddon: addon,
  pid: 'pid-1',
  props: {
    tab: { type: isSsh ? 'ssh' : 'local', ...tab },
    config
  },
  isSsh: () => isSsh,
  isLocal: () => !isSsh
})

test('the startup directory is typed before shell integration, and typed input follows it', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, {
    tab: { startDirectory: '/srv/project' },
    config: { showCmdSuggestions: true }
  })
  const { StartupQueue } = await loadQueue()
  // A hanging probe is the worst case the old order waited for: the directory
  // must not depend on it.
  const queue = new StartupQueue(host, { detectRemoteShell: () => new Promise(() => {}) })
  t.after(() => queue.dispose())
  let release
  queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
  queue.runInitScript()
  await tick()
  assert.deepEqual(addon.sent, [], 'nothing before the shell is ready')
  assert.equal(queue.inputGate.capture(addon, 'pwd\r'), true)
  assert.equal(queue.inputGate.capture(addon, 'echo ready\r'), true)
  release(true)
  await t.waitFor(() => assert.equal(addon.sent.length, 3))
  assert.deepEqual(addon.sent, [
    "cd -- '/srv/project'\r",
    'pwd\r',
    'echo ready\r'
  ])
})

test('a local prompt drawn before the queue starts is ready without new output', async (t) => {
  const addon = makeAddon({ getLastOutputTime: () => Date.now() - 500 })
  const host = makeHost(addon, {
    isSsh: false,
    config: { startDirectoryLocal: '/Users/me/project' }
  })
  host.localShell = '/bin/zsh'
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host)
  t.after(() => queue.dispose())
  queue.promptReadyQuietMs = 50
  queue.promptReadyTimeoutMs = 1000
  const started = Date.now()
  assert.equal(await queue.waitForFirstPrompt(addon), true)
  assert.ok(Date.now() - started < 500, 'no wait for a chunk that never arrives')
})

test('authentication keeps the directory queued and never blocks the response', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { tab: { startDirectory: '/srv/project' } })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  t.after(() => queue.dispose())
  let release
  queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
  queue.runInitScript()
  await tick()
  queue.inputGate.capture(addon, 'pwd\r')
  addon._passwordPromptDetected = true
  queue.pauseForPassword(addon)
  assert.equal(
    queue.inputGate.capture(addon, 'secret\r', true),
    false,
    'a password response is never buffered'
  )
  release(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, [], 'no directory command at a password prompt')
  assert.equal(queue.queue[0]?.type, 'startup_directory')

  addon._passwordPromptDetected = false
  queue.waitForFirstPrompt = async () => true
  queue.onShellPrompt()
  await t.waitFor(() => assert.ok(addon.sent.length >= 2))
  assert.deepEqual(addon.sent.slice(0, 2), [
    "cd -- '/srv/project'\r",
    'pwd\r'
  ])
})

test('an MFA prompt keeps the directory queued even without password detection', async (t) => {
  const addon = makeAddon()
  addon._isAuthPrompt = () => true
  const host = makeHost(addon, { tab: { startDirectory: '/srv/project' } })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  t.after(() => queue.dispose())
  queue.runInitScript()
  assert.equal(queue.pausedForPassword, addon, 'pause even when the challenge arrived before startup')
  queue.inputGate.capture(addon, '123456\r')
  assert.deepEqual(addon.sent, [], 'no cd into a one-time-code prompt')
  assert.equal(queue.queue[0]?.type, 'startup_directory')

  addon._isAuthPrompt = () => false
  queue.waitForFirstPrompt = async () => true
  queue.onShellPrompt()
  await t.waitFor(() => assert.ok(addon.sent.length >= 2))
  assert.deepEqual(addon.sent.slice(0, 2), [
    "cd -- '/srv/project'\r",
    '123456\r'
  ])
})

test('enabling SFTP follow while a directory is queued keeps the directory first', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, {
    tab: { startDirectory: '/srv/project' },
    config: { sftpPathFollowSsh: true }
  })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  t.after(() => queue.dispose())
  // Hold the drain loop: this test is about insertion order, not timing.
  queue.start = () => {}
  queue.runInitScript()
  await tick()
  queue.enqueueShellIntegration(true)
  assert.equal(queue.queue[0].type, 'startup_directory')
  assert.equal(
    queue.queue.filter(item => item.type === 'shell_integration').length,
    1
  )
})

test('a reconnect during the directory wait never writes to the new connection', async (t) => {
  const oldAddon = makeAddon()
  const freshAddon = makeAddon()
  const host = makeHost(oldAddon, { tab: { startDirectory: '/srv/a' } })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  t.after(() => queue.dispose())
  const releases = []
  queue.waitForFirstPrompt = () => new Promise(resolve => releases.push(resolve))
  queue.runInitScript()
  await tick()
  queue.inputGate.capture(oldAddon, 'old input\r')

  host.attachAddon = freshAddon
  host.props.tab.startDirectory = '/srv/b'
  queue.runInitScript()
  await tick()

  releases[0](true)
  await tick(50)
  assert.deepEqual(freshAddon.sent, [], 'the old generation typed nothing')
  assert.equal(queue.running, true, 'the new directory stage is in flight')

  releases[1](true)
  await t.waitFor(() => assert.equal(freshAddon.sent[0], "cd -- '/srv/b'\r"))
})

test('a local shell already in Downloads sends no cd before integration exists', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { isSsh: false, tab: { startDirectoryLocal: '/Users/jeff/Downloads' } })
  host.supportsLocalCwd = true
  host.supportsStartupCwd = true
  host.cmdAddon = { getCwd: () => '' }
  const { StartupQueue } = await loadQueue()
  let queries = 0
  const queue = new StartupQueue(host, {
    getLocalCwd: async () => { queries++; return '/Users/jeff/Downloads' }
  })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript('/bin/zsh')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, [], 'already in Downloads: keep the clean prompt, send no cd')
  assert.equal(queries, 1, 'read the real local shell cwd, not the uninstalled integration')
})

test('a shell profile that changed cwd still restores the saved local directory', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { isSsh: false, tab: { startDirectoryLocal: '/Users/jeff/Downloads' } })
  host.supportsLocalCwd = true
  host.supportsStartupCwd = true
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { getLocalCwd: async () => '/Users/jeff' })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript('/bin/zsh')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, ["cd -- '/Users/jeff/Downloads'\r"])
})

test('ordinary input waits for the native cwd check and is replayed without a redundant cd', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { isSsh: false, tab: { startDirectoryLocal: '/Users/jeff/Downloads' } })
  host.supportsLocalCwd = true
  host.supportsStartupCwd = true
  const { StartupQueue } = await loadQueue()
  let resolveCwd
  const queue = new StartupQueue(host, {
    getLocalCwd: () => new Promise(resolve => { resolveCwd = resolve })
  })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript('/bin/zsh')
  await t.waitFor(() => assert.equal(typeof resolveCwd, 'function'))
  assert.equal(queue.inputGate.capture(addon, 'pwd\r'), true)
  assert.deepEqual(addon.sent, [])
  resolveCwd('/Users/jeff/Downloads')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, ['pwd\r'])
})

test('a failed native cwd check falls back to restoring rather than cancelling', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { isSsh: false, tab: { startDirectoryLocal: '/Users/jeff/Downloads' } })
  host.supportsLocalCwd = true
  host.supportsStartupCwd = true
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { getLocalCwd: async () => { throw new Error('process exited') } })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript('/bin/zsh')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, ["cd -- '/Users/jeff/Downloads'\r"])
})

test('disposing during a native cwd check never replays old input', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { isSsh: false, tab: { startDirectoryLocal: '/Users/jeff/Downloads' } })
  host.supportsLocalCwd = true
  host.supportsStartupCwd = true
  const { StartupQueue } = await loadQueue()
  let resolveCwd
  const queue = new StartupQueue(host, {
    getLocalCwd: () => new Promise(resolve => { resolveCwd = resolve })
  })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript('/bin/zsh')
  await t.waitFor(() => assert.equal(typeof resolveCwd, 'function'))
  queue.inputGate.capture(addon, 'old input\r')
  queue.dispose()
  resolveCwd('/Users/jeff')
  await tick()
  assert.deepEqual(addon.sent, [])
})

test('a live cwd already at the target skips the redundant cd, a different one does not', async (t) => {
  const run = async (liveCwd) => {
    const addon = makeAddon()
    const host = makeHost(addon, {
      isSsh: false,
      config: { startDirectoryLocal: '/Users/me/project' }
    })
    host.localShell = '/bin/zsh'
    host.cmdAddon = { getCwd: () => liveCwd }
    const { StartupQueue } = await loadQueue()
    const queue = new StartupQueue(host)
    queue.waitForFirstPrompt = async () => true
    queue.runInitScript()
    await tick()
    queue.dispose()
    return addon.sent
  }
  assert.deepEqual(await run('/Users/me/project'), [])
  assert.deepEqual(await run('/Users/me/other'), ["cd -- '/Users/me/project'\r"])
})

test('a shell that is not ready is retried, not skipped', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { tab: { startDirectory: '/srv/project' } })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  const warnings = []
  queue.warn = text => warnings.push(text)
  t.after(() => queue.dispose())
  let attempts = 0
  queue.waitForFirstPrompt = async () => ++attempts > 1
  queue.runInitScript()
  queue.inputGate.capture(addon, 'pwd\r')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.equal(attempts, 2, 'the directory waited for a second window')
  assert.deepEqual(addon.sent, ["cd -- '/srv/project'\r", 'pwd\r'])
  assert.deepEqual(warnings, ['Waiting for the shell before restoring the startup directory.'])
})

test('a shell that never starts releases input after the give-up ceiling', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, { tab: { startDirectory: '/srv/project' } })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  const warnings = []
  queue.warn = text => warnings.push(text)
  queue.directoryGiveUpMs = 200
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => false
  queue.runInitScript()
  queue.inputGate.capture(addon, 'pwd\r')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, ['pwd\r'], 'the user is not held forever')
  assert.equal(warnings.length, 2)
  assert.match(warnings.at(-1), /not restored/)
})

test('authentication timeout preserves buffered input until a real shell prompt arrives', async (t) => {
  const addon = makeAddon()
  const host = makeHost(addon, {
    tab: { startDirectory: '/srv/project', runScripts: [{ script: 'echo ready' }] }
  })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  const warnings = []
  queue.warn = text => warnings.push(text)
  queue.authResumeGiveUpMs = 80
  t.after(() => queue.dispose())
  let release
  queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
  queue.runInitScript()
  queue.inputGate.capture(addon, 'pwd\r')
  addon._isAuthPrompt = () => true
  release(true)
  await t.waitFor(() => assert.equal(warnings.length, 1))
  assert.deepEqual(addon.sent, [], '认证未结束时不回放命令')
  assert.equal(queue.queue[0].type, 'startup_directory')
  assert.equal(queue.pausedForPassword, addon)
  assert.match(warnings[0], /Ctrl\+C.*discard buffered input/)
  addon._isAuthPrompt = () => false
  queue.waitForFirstPrompt = async () => true
  queue.hasStartupPrompt = async () => true // pwd returned to the shell
  queue.onShellPrompt()
  await t.waitFor(() => assert.deepEqual(addon.sent, ["cd -- '/srv/project'\r", 'pwd\r', 'echo ready\r']))
})

test('an authentication prompt is told apart from a shell prompt ending in a keyword', async (t) => {
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
  const addon = new AttachAddon({ write: () => {} }, { readyState: 1, send: () => {} })
  t.after(() => addon.dispose())
  for (const line of [
    'PS C:\\src\\login>',
    'PS C:\\work\\password>',
    'me@host:~/token>',
    'me@host:~/project/password>'
  ]) {
    addon._lastOutputLine = line
    assert.equal(addon._isAuthPrompt(), false, line)
  }
  for (const line of [
    'Password:',
    'user@host password: ',
    '[sudo] password for jeff:',
    'Verification code: ',
    'Authenticator code: ',
    'Senha:',
    'Пароль:'
  ]) {
    addon._lastOutputLine = line
    assert.equal(addon._isAuthPrompt(), true, line)
  }
})

test('broadcast input waits behind a target tab that is restoring its directory', async (t) => {
  const { sendBroadcastToTarget } = await import('../../client/components/terminal/startup-broadcast.js')
  const { StartupInputGate } = await import('../../client/components/terminal/startup-input-gate.js')
  const gate = new StartupInputGate()
  const targetAddon = { _passwordPromptDetected: false, _isAuthPrompt: () => false }
  const sent = []
  const target = {
    attachAddon: targetAddon,
    startupQueue: { inputGate: gate, pausedForPassword: null },
    socket: { send: data => sent.push(data) }
  }
  t.after(() => gate.dispose())
  gate.begin(targetAddon)
  assert.equal(sendBroadcastToTarget(target, 'ls\r'), true)
  assert.deepEqual(sent, [], 'not sent before the directory')
  const replayed = []
  gate.release(targetAddon, data => replayed.push(data))
  assert.deepEqual(replayed, ['ls\r'])
  assert.equal(sendBroadcastToTarget(target, 'whoami\r'), false)
  assert.deepEqual(sent, ['whoami\r'], 'sent normally once the gate is open')
})

test('integration is skipped while a replayed command keeps producing output', async (t) => {
  const addon = makeAddon({ waitForOutputIdle: async () => false })
  const host = makeHost(addon, {
    tab: { startDirectory: '/srv/project' },
    config: { showCmdSuggestions: true }
  })
  const { StartupQueue } = await loadQueue()
  const queue = new StartupQueue(host, { detectRemoteShell: async () => 'bash' })
  t.after(() => queue.dispose())
  let release
  let firstPrompt = true
  queue.waitForFirstPrompt = () => firstPrompt
    ? new Promise(resolve => {
      release = () => {
        firstPrompt = false
        resolve(true)
      }
    })
    : Promise.resolve(true)
  queue.runInitScript()
  await tick()
  queue.inputGate.capture(addon, 'ping example.com\r')
  release(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, [
    "cd -- '/srv/project'\r",
    'ping example.com\r'
  ])
  assert.equal(queue.shellInjected, false, 'a busy command keeps the plain terminal')
  assert.equal(addon.outputSuppressed, false, 'its output is never hidden')
})

test('buffered keys are counted once, when replayed, not when held', async (t) => {
  const { StartupQueue } = await loadQueue()
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
  global.document = { hidden: true }
  const sent = []
  const socket = { readyState: 1, send: data => sent.push(data) }
  const term = { write: () => {} }
  const addon = new AttachAddon(term, socket)
  await addon._initBase()
  addon.hasReceivedInitialData = true
  addon.waitForOutputIdle = async () => true
  const host = {
    attachAddon: addon,
    notifyOnData: () => {},
    props: { tab: { type: 'ssh', startDirectory: '/srv/project' }, config: {} }
  }
  term.parent = host
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  host.startupQueue = queue
  t.after(() => {
    queue.dispose()
    addon.dispose()
  })
  let release
  queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
  queue.runInitScript()
  await tick()

  addon.sendToServer('abc')
  assert.equal(addon._pendingInputLength, 0, 'a held key is not counted as sent')
  release(true)
  await t.waitFor(() => assert.deepEqual(sent, ["cd -- '/srv/project'\r", 'abc']))
  assert.equal(addon._pendingInputLength, 3, 'replayed once, not twice')
})

test('the real send path holds ordinary input behind the directory but passes a password', async (t) => {
  const { StartupQueue } = await loadQueue()
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
  global.document = { hidden: true }
  const sent = []
  const socket = { readyState: 1, send: data => sent.push(data) }
  const term = { write (data, done) { done?.() } }
  const addon = new AttachAddon(term, socket)
  await addon._initBase()
  addon.hasReceivedInitialData = true
  addon.waitForOutputIdle = async () => true
  const host = {
    attachAddon: addon,
    notifyOnData: () => {},
    props: {
      tab: { type: 'ssh', startDirectory: '/srv/project' },
      config: {}
    }
  }
  term.parent = host
  const queue = new StartupQueue(host, { detectRemoteShell: async () => '' })
  host.startupQueue = queue
  t.after(() => {
    queue.dispose()
    addon.dispose()
  })
  let release
  queue.waitForFirstPrompt = () => new Promise(resolve => { release = resolve })
  queue.runInitScript()
  await tick()

  addon._passwordPromptDetected = true
  addon.sendToServer('secret\r')
  addon._passwordPromptDetected = false
  assert.deepEqual(sent, ['secret\r'], 'a password response goes out immediately')

  addon.writeToTerminal('Verification code: ')
  addon.sendToServer('123456\r')
  assert.deepEqual(sent, ['secret\r', '123456\r'], 'an MFA response goes out immediately')

  addon.sendToServer('pwd\r')
  addon.sendToServer('echo ready\r')
  assert.deepEqual(sent, ['secret\r', '123456\r'], 'ordinary input waits for the directory')

  release(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['secret\r', '123456\r'], 'silence after the OTP is not proof of login')
  queue.waitForFirstPrompt = async () => true
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(sent.length, 5))
  assert.deepEqual(sent, [
    'secret\r',
    '123456\r',
    "cd -- '/srv/project'\r",
    'pwd\r',
    'echo ready\r'
  ])
})
