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
    { type: 'delayed_script', isLast: true, execute: () => addon._sendData('echo ready\r', true) }
  ]
  queue.authResumeGiveUpMs = 10
  queue.warn = () => {}
  queue.scheduleAuthResume(addon, queue.token)
  await tick(40)
  assert.deepEqual(sent, [], '认证未结束时不得回放命令')
  assert.equal(queue.pausedForPassword, addon)
  assert.equal(queue.queue[0].type, 'startup_directory', '超时也不取消恢复目录')
  addon._isAuthPrompt = () => false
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
  addon.sendToServer('\x03')
  assert.deepEqual(sent, ['\x03'], 'Ctrl+C 不能被目录恢复屏障缓存')
  assert.equal(queue.inputGate.isActive(addon), true)
  addon.sendToServer('pwd\r')
  assert.deepEqual(sent, ['\x03'], '普通命令仍等待恢复目录')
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
    const { queue, addon, sent } = await session(t)
    queue.hadBufferedUserInput = true
    queue.hasStartupPrompt = async (_, options) => {
      assert.equal(options.duringStartup, true)
      return atPrompt
    }
    let suppressed = false
    addon.startOutputSuppression = (_, done) => { suppressed = true; done(true) }
    // cat/read 已提交后可能既没有待提交字符，也没有新的输出。
    addon._lineHasUnsubmittedInput = () => false
    await queue.injectShellIntegration()
    assert.equal(suppressed, atPrompt)
    assert.equal(sent.length, atPrompt ? 1 : 0, '安静不等于 shell 提示符')
  })
}
