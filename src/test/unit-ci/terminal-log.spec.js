const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadStoreModule } = require('../common/load-store-actions')

async function fixture (t) {
  const dialog = Promise.withResolvers()
  const writeFile = t.mock.fn(async () => true)
  const start = t.mock.fn(async () => 'ok')
  const success = t.mock.fn()
  const onError = t.mock.fn()
  const { logMixin } = await loadStoreModule('../components/terminal/mixins/term-log.tsx', {
    translate: key => key,
    fs: { writeFile },
    store: { onError }
  }, {
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../../services/dialogs.ts': { saveDialog: () => dialog.promise },
    '../terminal-apis.ts': { startTerminalLogFile: start },
    '../../sftp/file-read.ts': { getFolderFromFilePath: () => ({ path: '/logs', name: 'test.log' }) },
    '../../common/notification': { notification: { success } }
  })
  const { contentMixin } = await import('../../client/components/terminal/mixins/term-content.ts')
  const pane = {
    ...contentMixin,
    ...logMixin,
    pid: 'test',
    props: { logName: 'test' },
    state: {},
    term: { buffer: { active: { length: 0 } } },
    syncTermInfo: t.mock.fn(),
    setState: t.mock.fn()
  }
  const confirm = () => dialog.resolve({ filePath: '/logs/test.log' })
  return { pane, writeFile, start, success, onError, confirm }
}

for (const action of ['onSaveTerminalLog', 'onRecord']) {
  test(action + ' ignores a dialog result after the terminal closes', async t => {
    const { pane, writeFile, start, success, confirm } = await fixture(t)
    const pending = pane[action]()
    pane.onClose = true
    pane.term = null
    confirm()
    await pending
    for (const callback of [writeFile, start, success, pane.syncTermInfo]) {
      assert.equal(callback.mock.callCount(), 0)
    }
  })
}

test('a live empty terminal still saves a valid empty log', async t => {
  const { pane, writeFile, start, success, confirm } = await fixture(t)
  const pending = pane.onSaveTerminalLog()
  confirm()
  await pending
  assert.deepEqual([...writeFile.mock.calls[0].arguments], ['/logs/test.log', ''])
  assert.equal(start.mock.callCount(), 1)
  assert.equal(success.mock.callCount(), 1)
})

test('a failed log write does not start recording or report success', async t => {
  const { pane, writeFile, start, success, onError, confirm } = await fixture(t)
  writeFile.mock.mockImplementation(async () => false)
  const pending = pane.onSaveTerminalLog()
  confirm()
  await pending
  assert.equal(onError.mock.callCount(), 1)
  assert.equal(start.mock.callCount(), 0)
  assert.equal(success.mock.callCount(), 0)
})

test('a restored screen can be saved even when the new connection never opened', async t => {
  const { pane, writeFile, start, success, confirm } = await fixture(t)
  delete pane.pid
  pane.state.sessionStopped = true
  pane.term.buffer.active = {
    length: 1,
    getLine: () => ({ translateToString: () => 'restored text' })
  }
  const pending = pane.onSaveTerminalLog()
  confirm()
  await pending
  assert.equal(writeFile.mock.callCount(), 1)
  assert.equal(writeFile.mock.calls[0].arguments[1], 'restored text')
  assert.equal(start.mock.callCount(), 0)
  assert.equal(pane.syncTermInfo.mock.callCount(), 0)
  assert.equal(success.mock.callCount(), 1)
})
