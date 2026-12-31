const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = { et: { isMac: true, isWin: false }, store: { triggerResize () {} } }
global.document = { hidden: true }
const tick = ms => new Promise(resolve => setTimeout(resolve, ms))

async function session (t) {
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.js')
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
  const sent = []
  const broadcast = []
  const term = { write (data, done) { done?.() } }
  const host = {
    props: { tab: { type: 'ssh' }, config: { showCmdSuggestions: true }, broadcastInput: true },
    isSsh: () => true,
    isLocal: () => false,
    isActiveTerminal: () => true,
    resetTypedLine () {},
    handleInputEvent () {},
    notifyOnData () {}
  }
  const socket = {
    readyState: 1,
    send (data) {
      sent.push(data)
      if (!host.sendingBatchInput && host.isActiveTerminal() && host.props.broadcastInput) broadcast.push(data)
    }
  }
  const addon = new AttachAddon(term, socket)
  host.attachAddon = addon
  host.socket = socket
  term.parent = host
  const queue = new StartupQueue(host, { detectRemoteShell: async () => 'bash' })
  host.startupQueue = queue
  await addon._initBase()
  addon.hasReceivedInitialData = true
  addon.waitForOutputIdle = async () => true
  queue.waitForFirstPrompt = async () => true
  t.after(() => { queue.dispose(); addon.dispose() })
  return { queue, addon, host, sent, broadcast }
}

test('an echoed username response can be entered character by character', async t => {
  const { queue, addon, sent } = await session(t)
  queue.inputGate.begin(addon)
  queue.pausedForPassword = addon
  addon.writeToTerminal('Username: ')
  addon.sendToServer('j')
  addon.writeToTerminal('j')
  addon.sendToServer('e')
  addon.writeToTerminal('e')
  addon.sendToServer('\r')
  assert.deepEqual(sent, ['j', 'e', '\r'])
  addon.sendToServer('pwd\r')
  assert.deepEqual(sent, ['j', 'e', '\r'], '提交认证行后，普通命令仍等待真实提示符')
})

test('buffered keyboard input preserves its original broadcast targets after the source loses focus', async t => {
  const { captureBroadcastTargets, broadcastToTargets } = await import('../../client/components/terminal/startup-broadcast.js')
  const { queue, addon, host, sent } = await session(t)
  const received = []
  const lateReceived = []
  const target = { socket: { readyState: 1, send: data => received.push(data) }, attachAddon: {} }
  const refs = new Map([['term-source', host], ['term-target', target]])
  host.id = 'term-source'
  host.canReceiveBroadcast = () => true
  host.getBroadcastTargets = () => captureBroadcastTargets(host, refs)
  host.broadcastSocketData = (data, targets = host.getBroadcastTargets()) => broadcastToTargets(data, targets)
  queue.inputGate.begin(addon)
  addon.sendToServer('pwd\r')
  host.isActiveTerminal = () => false
  refs.set('term-later', { socket: { readyState: 1, send: data => lateReceived.push(data) }, attachAddon: {} })
  queue.replayBufferedInput(addon)
  assert.deepEqual(sent, ['pwd\r'])
  assert.deepEqual(received, ['pwd\r'])
  assert.deepEqual(lateReceived, [], '不能把旧输入广播给后来打开的 tab')
})

test('snapshot delivery to an active ready target never rebroadcasts to the source', async t => {
  const { captureBroadcastTargets, broadcastToTargets } = await import('../../client/components/terminal/startup-broadcast.js')
  const source = await session(t)
  const target = await session(t)
  source.host.id = 'term-source'
  target.host.id = 'term-target'
  target.host.isActiveTerminal = () => false
  const refs = new Map([['term-source', source.host], ['term-target', target.host]])
  source.host.canReceiveBroadcast = () => true
  source.host.getBroadcastTargets = () => captureBroadcastTargets(source.host, refs)
  source.host.broadcastSocketData = (data, targets = source.host.getBroadcastTargets()) => broadcastToTargets(data, targets)
  source.queue.inputGate.begin(source.addon)
  source.addon.sendToServer('pwd\r')
  source.host.isActiveTerminal = () => false
  target.host.isActiveTerminal = () => true
  source.queue.replayBufferedInput(source.addon)
  assert.deepEqual(source.sent, ['pwd\r'])
  assert.deepEqual(target.sent, ['pwd\r'])
  assert.deepEqual(target.broadcast, [], '目标已就绪且变为活动 tab，也不能再次广播')
})

test('broadcast authentication input retains the entire echoed username line', async t => {
  const { sendBroadcastToTarget } = await import('../../client/components/terminal/startup-broadcast.js')
  const { queue, addon, host, sent } = await session(t)
  queue.inputGate.begin(addon)
  queue.pausedForPassword = addon
  addon.writeToTerminal('Username: ')
  sendBroadcastToTarget(host, 'j')
  addon.writeToTerminal('j')
  sendBroadcastToTarget(host, 'e')
  addon.writeToTerminal('e')
  sendBroadcastToTarget(host, '\r')
  assert.deepEqual(sent, ['j', 'e', '\r'])
  assert.equal(addon._startupAuthInputActive, false)
  assert.equal(sendBroadcastToTarget(host, 'pwd\r'), true)
  assert.deepEqual(sent, ['j', 'e', '\r'])
})

test('authentication timeout never submits buffered commands or startup scripts as credentials', async t => {
  const { queue, addon, sent } = await session(t)
  queue.inputGate.begin(addon)
  queue.inputGate.capture(addon, 'pwd\r')
  queue.pausedForPassword = addon
  addon._isAuthPrompt = () => true
  queue.queue = [
    { type: 'startup_directory', command: "cd -- '/srv/project'", folder: '/srv/project' },
    { type: 'delayed_script', script: 'echo ready', isLast: true, execute: () => addon._sendData('echo ready\r', true) }
  ]
  queue.authResumeGiveUpMs = 10
  queue.warn = () => {}
  queue.scheduleAuthResume(addon, queue.token)
  await tick(40)
  assert.deepEqual(sent, [], '认证未结束时不得回放命令')
  assert.equal(queue.pausedForPassword, addon)
  assert.equal(queue.queue[0].type, 'startup_directory', '超时也不取消恢复目录')
  addon._isAuthPrompt = () => false
  queue.hasStartupPrompt = async () => true
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ["cd -- '/srv/project'\r", 'pwd\r', 'echo ready\r'])
})

test('broadcast input replay cannot broadcast back when its target becomes active', async t => {
  const { sendBroadcastToTarget } = await import('../../client/components/terminal/startup-broadcast.js')
  const { queue, addon, host, sent, broadcast } = await session(t)
  host.isActiveTerminal = () => false
  queue.inputGate.begin(addon)
  assert.equal(sendBroadcastToTarget(host, 'show version\r'), true)
  host.isActiveTerminal = () => true
  queue.replayBufferedInput(addon)
  assert.deepEqual(sent, ['show version\r'])
  assert.deepEqual(broadcast, [], '来自其他 tab 的广播不能再次广播')
})

test('batch input keeps its no-broadcast context after startup replay', async t => {
  const { queue, addon, host, sent, broadcast } = await session(t)
  queue.inputGate.begin(addon)
  host.sendingBatchInput = true
  addon._sendData('echo selected\r')
  host.sendingBatchInput = false
  queue.replayBufferedInput(addon)
  assert.deepEqual(sent, ['echo selected\r'])
  assert.deepEqual(broadcast, [], '回放不能把批量输入发给未选择的 tab')
  assert.equal(host.sendingBatchInput, false)
})

test('Ctrl+C immediately interrupts startup output without cancelling directory recovery', async t => {
  const { queue, addon, sent } = await session(t)
  queue.inputGate.begin(addon)
  addon.sendToServer('echo cancelled ')
  addon.sendToServer('\x03')
  assert.deepEqual(sent, ['\x03'], 'Ctrl+C 不能被目录恢复屏障缓存')
  assert.equal(queue.inputGate.isActive(addon), true)
  addon.sendToServer('pwd\r')
  assert.deepEqual(sent, ['\x03'], '普通命令仍等待恢复目录')
  queue.replayBufferedInput(addon)
  assert.deepEqual(sent, ['\x03', 'pwd\r'])
})

test('an echoed username stays in authentication across the directory readiness check', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  queue.runInitScript()
  addon.writeToTerminal('Username: ')
  addon.sendToServer('\x1b[I')
  assert.equal(addon._startupAuthInputActive, false, 'a focus report cannot start an authentication line')
  addon.sendToServer('a')
  addon.writeToTerminal('a')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['\x1b[I', 'a'])
  addon.sendToServer('b\r')
  addon.sendToServer('pwd\r')
  assert.deepEqual(sent, ['\x1b[I', 'a', 'b\r'])
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['\x1b[I', 'a', 'b\r', "cd -- '/srv'\r", 'pwd\r'])
})

test('a fast OTP reply during a cwd lookup cannot release delayed startup writes', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.isLocal = () => true
  host.isSsh = () => false
  host.supportsStartupCwd = true
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectoryLocal = '/srv'
  host.props.tab.runScripts = [{ script: 'echo ready' }]
  const lookup = Promise.withResolvers()
  let checking = false
  queue.getLocalCwd = () => {
    checking = true
    return lookup.promise
  }
  queue.runInitScript()
  await t.waitFor(() => assert.equal(checking, true))
  addon.writeToTerminal('Verification code: ')
  addon._sendData('123456\r')
  addon._keepaliveInterval = 0
  addon._checkKeepalive()
  lookup.resolve('/home')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['123456\r'])
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['123456\r', "cd -- '/srv'\r", 'echo ready\r'])
})

test('a held partial line prevents a command, its Expect response and later scripts', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  host.props.tab.runScripts = [
    { script: 'echo ready' },
    { type: 'expect', prompt: 'Ready?', response: 'yes' },
    { script: 'next' }
  ]
  const warnings = []
  queue.warn = text => warnings.push(text)
  queue.runInitScript()
  addon.sendToServer('echo typing ')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ["cd -- '/srv'\r", 'echo typing '])
  assert.equal(queue.expect, null)
  assert.match(warnings[0], /scripts were skipped/)
  addon.sendToServer('more\r')
  assert.equal(sent.at(-1), 'more\r')
})

test('new input invalidates a pending prompt check before a startup script', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  host.props.tab.runScripts = [{ script: 'echo ready' }]
  const probe = Promise.withResolvers()
  let checking = false
  queue.hasStartupPrompt = () => {
    checking = true
    return probe.promise
  }
  queue.runInitScript()
  addon.sendToServer('pwd\r')
  await t.waitFor(() => assert.equal(checking, true))
  addon.sendToServer('cat\r')
  probe.resolve(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ["cd -- '/srv'\r", 'pwd\r', 'cat\r'])
})

test('the default empty script row never delays or warns about normal typing', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.runScripts = [{ script: '', delay: 500 }]
  const warnings = []
  queue.warn = message => warnings.push(message)
  queue.runInitScript()
  addon.sendToServer('ls')
  assert.equal(queue.running, false)
  assert.deepEqual(sent, ['ls'])
  assert.deepEqual(warnings, [])
})

test('an empty delayed row cannot arm Expect against a user command', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.runScripts = [
    { script: 'echo warmup' },
    { script: '', delay: 500 },
    { type: 'expect', prompt: 'Ready?', response: 'yes' }
  ]
  const delay = Promise.withResolvers()
  const waiting = Promise.withResolvers()
  queue.waitForScriptDelay = () => { waiting.resolve(); return delay.promise }
  queue.hasStartupPrompt = async () => false
  queue.runInitScript()
  await waiting.promise
  addon.sendToServer('my-command\r')
  delay.resolve()
  await t.waitFor(() => assert.ok(!queue.running || queue.expect))
  addon.writeToTerminal('my-command\r\nReady? ')
  await tick(0)
  assert.equal(queue.expect, null)
  assert.deepEqual(sent, ['echo warmup\r', 'my-command\r'])
})

test('typing a partial quick command during a script delay keeps the line intact', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.runScripts = [{ script: 'echo ready', delay: 50 }]
  queue.runInitScript()
  addon._sendData('echo partial ')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['echo partial '])
})

test('local typing after cd prevents integration from hiding or submitting the line', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.isLocal = () => true
  host.isSsh = () => false
  host.localShell = '/bin/zsh'
  host.props.tab.startDirectoryLocal = '/srv'
  const prompt = Promise.withResolvers()
  queue.waitForFirstPrompt = async () => sent.length ? prompt.promise : true
  queue.runInitScript()
  await t.waitFor(() => assert.equal(sent.length, 1))
  addon.sendToServer('echo hi')
  prompt.resolve(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.equal(addon.outputSuppressed, false)
  assert.deepEqual(sent, ["cd -- '/srv'\r", 'echo hi'])
})

test('a colored password prompt is detected before any automatic startup write', async t => {
  const { addon } = await session(t)
  addon.writeToTerminal('\x1b[31mPass')
  addon.writeToTerminal('word: ')
  assert.equal(addon._passwordPromptDetected, true)
  assert.ok(addon._lastOutputLine.includes('\x1b[31mPassword:'))
})

for (const atPrompt of [false, true]) {
  test(`replayed input permits integration only after a verified prompt (${atPrompt})`, async t => {
    const { queue, host, addon, sent } = await session(t)
    host.props.tab.startDirectory = '/srv'
    queue.hasStartupPrompt = async (_, options) => {
      assert.equal(options.duringStartup, true)
      return atPrompt
    }
    let suppressed = false
    addon.startOutputSuppression = (_, done) => { suppressed = true; done(true) }
    // cat/read 已提交后可能既没有待提交字符，也没有新的输出。
    addon._lineHasUnsubmittedInput = () => false
    queue.runInitScript()
    addon.sendToServer('cat\r')
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(suppressed, atPrompt)
    assert.deepEqual(sent.slice(0, 2), ["cd -- '/srv'\r", 'cat\r'])
    assert.equal(sent.length, atPrompt ? 3 : 2, '安静不等于 shell 提示符')
  })
}

for (const chunks of [
  ['Verification code:\r\n'],
  ['Verification code: ', '\r', '\n'],
  ['Verification code:\r\n\x1b[?25h'],
  ['Username:\r\n', '\x1b[K']
]) {
  test(`a login field on the next line stays usable for ${JSON.stringify(chunks)}`, async t => {
    const { queue, host, addon, sent } = await session(t)
    host.props.config.showCmdSuggestions = false
    host.props.tab.startDirectory = '/srv'
    queue.runInitScript()
    addon.sendToServer('pwd\r')
    chunks.forEach(addon.writeToTerminal)
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.pausedForPassword, addon)
    addon.sendToServer('123456\r')
    assert.deepEqual(sent, ['123456\r'])
    queue.onShellPrompt()
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(sent, ['123456\r', "cd -- '/srv'\r", 'pwd\r'])
  })
}

test('a trigger can answer before a trailing color sequence is complete', async t => {
  const { createTriggerManager } = await import('../../client/components/terminal/automation/index.js')
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  const manager = createTriggerManager({
    attachAddon: addon,
    send: payload => addon._sendData(payload),
    getTriggers: () => [{
      id: 'login',
      match: { type: 'text', value: 'Verification code:' },
      action: { type: 'send', value: 'test-response' },
      sendEnter: true
    }]
  })
  t.after(() => manager.dispose())
  queue.runInitScript()
  addon.sendToServer('pwd\r')
  addon.writeToTerminal('Verification code: \x1b[')
  await t.waitFor(() => assert.deepEqual(sent, ['test-response\r']))
  addon.writeToTerminal('0m')
  assert.equal(queue.pausedForPassword, addon)
  assert.deepEqual(queue.inputGate.pending, ['pwd\r'])
  addon.writeToTerminal('\r\nuser@host:~$ ')
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['test-response\r', "cd -- '/srv'\r", 'pwd\r'])
})

test('a broadcast focus change cannot begin a response to an out-of-band challenge', async t => {
  const { sendBroadcastToTarget } = await import('../../client/components/terminal/startup-broadcast.js')
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  queue.runInitScript()
  addon.writeToTerminal('OTP: ')
  await t.waitFor(() => assert.equal(queue.running, false))
  sendBroadcastToTarget(host, '\x1b[I')
  assert.equal(addon._startupAuthInputActive, false)
  addon.writeToTerminal('\r\nuser@host:~$ ')
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ["cd -- '/srv'\r"])
})

test('without a start directory MFA still pauses a delayed script, but a matching Expect can respond', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.runScripts = [{ script: 'echo ready', delay: 25 }]
  queue.runInitScript()
  addon.writeToTerminal('OTP: ')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, [])
  addon.sendToServer('123456\r')
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['123456\r', 'echo ready\r'])
  addon.writeToTerminal('Username: ')
  host.props.tab.runScripts = [{ type: 'expect', prompt: 'Username:', response: 'alice' }]
  queue.runInitScript()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.equal(sent.at(-1), 'alice\r')
})

test('an OSC prompt after a password response cannot submit subsequent typing', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.runScripts = [{ script: 'sudo -v' }, { script: 'echo ready' }]
  queue.runInitScript()
  addon.writeToTerminal('Password: ')
  await t.waitFor(() => assert.equal(queue.running, false))
  addon.sendToServer('test\r')
  addon.sendToServer('echo typing ')
  queue.onShellPrompt()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['sudo -v\r', 'test\r', 'echo typing '])
})

test('a cancelled directory wait cannot unlock the replacement drain', async t => {
  const { queue, host, addon } = await session(t)
  const replacement = await session(t)
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/one'
  queue.waitForFirstPrompt = connection => connection === addon ? first.promise : second.promise
  queue.runInitScript()
  addon.writeToTerminal('Verification code: ')
  addon.sendToServer('\x03')
  host.attachAddon = replacement.addon
  replacement.host.startupQueue = queue
  host.props.tab.startDirectory = '/two'
  host.props.tab.runScripts = [{ script: 'echo second' }]
  queue.runInitScript()
  first.resolve(true)
  await tick(0)
  assert.equal(queue.running, true)
  assert.deepEqual(replacement.sent, [])
  second.resolve(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(replacement.sent, ["cd -- '/two'\r", 'echo second\r'])
})

test('enabling SFTP follow after the initial drain checks the foreground job', async t => {
  const { queue, host, addon, sent } = await session(t)
  host.props.config.showCmdSuggestions = false
  host.props.tab.startDirectory = '/srv'
  queue.runInitScript()
  await t.waitFor(() => assert.equal(queue.running, false))
  addon.writeToTerminal('user@host:/srv$ ')
  addon.sendToServer('cat\r')
  addon.writeToTerminal('cat\r\n')
  queue.hasStartupPrompt = async () => false
  addon.startOutputSuppression = (_, done) => done(true)
  queue.enqueueShellIntegration(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ["cd -- '/srv'\r", 'cat\r'])
  queue.hasStartupPrompt = async () => true
  queue.enqueueShellIntegration(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.match(sent[2], /ELECTERM_SHELL_INTEGRATION/)
  assert.equal(sent[3], '\r')
})

for (const prompt of ['user@host:/srv$ ', 'Switch(config)#']) {
  test(`enabling SFTP follow after a move respects the previous session at ${prompt.trim()}`, async t => {
    const source = await session(t)
    source.addon.writeToTerminal(prompt)
    if (prompt.endsWith('$ ')) {
      source.addon.sendToServer('cat\r')
      source.addon.writeToTerminal('cat\r\n')
    }
    const { addon, queue, sent } = await session(t)
    addon.restoreMoveInputState(source.addon.getMoveInputState())
    queue.hasStartupPrompt = async () => false
    addon.startOutputSuppression = (_, done) => done(true)
    queue.enqueueShellIntegration(true)
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(sent.length, 0)
  })
}
