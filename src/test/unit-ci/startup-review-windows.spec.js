const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = { et: { isMac: false, isWin: true }, store: { triggerResize () {} } }

test('a Windows startup directory accepts a prompt already received during attach', async t => {
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.js')
  const sent = []
  const lastOutput = Date.now() - 1000
  const addon = {
    hasReceivedInitialData: true,
    getLastOutputTime: () => lastOutput,
    _sendData: data => sent.push(data),
    waitForOutputIdle: async () => true
  }
  const queue = new StartupQueue({
    attachAddon: addon,
    props: {
      tab: { type: 'local', startDirectoryLocal: 'D:\\work' },
      config: { execWindows: 'cmd.exe' }
    },
    isLocal: () => true,
    isSsh: () => false
  })
  t.after(() => queue.dispose())
  queue.promptReadyQuietMs = 10
  queue.directoryReadyTimeoutMs = 50
  queue.directoryGiveUpMs = 60
  queue.warn = () => {}
  queue.runInitScript('cmd.exe')
  await t.waitFor(() => assert.equal(queue.running, false))
  assert.deepEqual(sent, ['cd /d "D:\\work"\r'])
})
