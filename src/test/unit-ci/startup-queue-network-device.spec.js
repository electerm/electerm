const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = {
  et: { isWin: false, isMac: true },
  store: { triggerResize: () => {} },
  initFolder: ''
}

const loadQueue = () => import('../../client/components/terminal/startup-queue.js')

const makeAddon = (startupOutput = '', { autoEnd = false } = {}) => {
  const addon = {
    sent: [],
    disposed: false,
    outputSuppressed: false,
    hasReceivedInitialData: true,
    suppressionCalls: 0,
    _passwordPromptDetected: false,
    _sendData: data => addon.sent.push(data),
    onInitialData: cb => cb(),
    getLastOutputTime: () => Date.now() - 2000,
    getStartupOutput: () => startupOutput,
    startOutputSuppression: (timeout, onEnd) => {
      addon.suppressionCalls++
      addon.outputSuppressed = true
      addon.endSuppression = onEnd
      if (autoEnd) setTimeout(() => onEnd(false), 0)
    },
    stopOutputSuppression: () => {
      addon.outputSuppressed = false
    },
    waitForOutputIdle: () => Promise.resolve(true),
    _lineHasUnsubmittedInput: () => false
  }
  return addon
}

const makeQueue = async (addon, { detectRemoteShell = async () => 'bash' } = {}) => {
  const { StartupQueue } = await loadQueue()
  const host = {
    attachAddon: addon,
    pid: 'switch-1',
    props: {
      tab: { type: 'ssh' },
      config: { showCmdSuggestions: true }
    },
    isSsh: () => true,
    isLocal: () => false,
    isTelnet: () => false,
    isSerial: () => false
  }
  const queue = new StartupQueue(host, { detectRemoteShell })
  queue.waitForFirstPrompt = async () => true
  return queue
}

for (const [name, screen] of [
  ['Huawei', 'Huawei Versatile Routing Platform Software\r\n<HUAWEI>'],
  ['H3C', '<H3C>'],
  ['Cisco', 'Switch(config)#'],
  ['Juniper', 'Juniper Networks, Inc.\r\n{master:0}\r\nuser@host>']
]) {
  test(`${name} startup screen never receives a hidden integration script`, async (t) => {
    const addon = makeAddon(screen, { autoEnd: true })
    const queue = await makeQueue(addon)
    t.after(() => queue.dispose())
    queue.runInitScript()
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(addon.sent, [], 'no script or control bytes are typed into the device CLI')
    assert.equal(addon.suppressionCalls, 0, 'the screen is never hidden')
    assert.equal(queue.shellInjected, false)
  })
}

test('a failed probe keeps the plain terminal even for an ordinary shell screen', async (t) => {
  const addon = makeAddon('user@host:~$ ', { autoEnd: true })
  const queue = await makeQueue(addon, { detectRemoteShell: async () => '' })
  t.after(() => queue.dispose())
  queue.runInitScript()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, [])
  assert.equal(addon.suppressionCalls, 0)
})

test('a confirmed shell without network device fingerprints still installs integration', async (t) => {
  const addon = makeAddon('Welcome to Ubuntu\r\nuser@host:~$ ')
  const queue = await makeQueue(addon)
  t.after(() => queue.dispose())
  queue.runInitScript()
  await t.waitFor(() => assert.equal(addon.sent.length, 1))
  assert.match(addon.sent[0], /ELECTERM_SHELL_INTEGRATION/)
  assert.equal(addon.suppressionCalls, 1)
  addon.endSuppression(true)
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.equal(queue.shellInjected, true)
})

test('the default probe dependency does not assume sh', async (t) => {
  const { StartupQueue } = await loadQueue()
  const addon = makeAddon('user@host:~$ ', { autoEnd: true })
  const queue = new StartupQueue({
    attachAddon: addon,
    props: { tab: { type: 'ssh' }, config: { showCmdSuggestions: true } },
    isSsh: () => true,
    isLocal: () => false
  })
  t.after(() => queue.dispose())
  queue.waitForFirstPrompt = async () => true
  queue.runInitScript()
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(addon.sent, [])
  assert.equal(addon.suppressionCalls, 0)
})
