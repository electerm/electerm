const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')
const model = require('../../client/models/transfer.ts')

function download (id) {
  return { id, tabId: 'source', typeFrom: 'remote', typeTo: 'local', fromPath: '/' + id, toPath: '/temp/' + id }
}

test('a moving or closed pane blocks the whole batch before any job is marked', async () => {
  const jobs = [
    download('one'),
    { ...download('two'), localTabId: 'local', targetTabId: 'target' }
  ]
  const store = { tabs: [{ id: 'source' }, { id: 'local' }, { id: 'target' }], fileTransfers: [] }
  const warnings = []
  let batch = 0
  const { default: actions, offeredTabs } = await load.loadStoreModule('transfer-list', { store }, {
    '../common/uid': () => ++batch,
    '../components/common/message': { warning: text => warnings.push(text) },
    '../models/transfer.ts': model
  })
  offeredTabs.add('local')
  assert.equal(actions.addTransferList(jobs), false)
  offeredTabs.delete('local')
  store.tabs.pop()
  assert.equal(actions.addTransferList(jobs), false)
  assert.equal(warnings.length, 2)
  assert.equal(store.fileTransfers.length, 0)
  assert.equal(jobs[0].transferBatch, undefined)

  store.tabs.push({ id: 'target' })
  assert.equal(actions.addTransferList(jobs), true)
  assert.equal(store.fileTransfers[0], jobs[0])
  assert.deepEqual(jobs.map(t => t.transferBatch), [1, 1])
  actions.updateTransfer('one', { transferred: 20, percent: null })
  actions.updateTransfer('missing', { percent: 100 })
  assert.equal(jobs[0].percent, null)
  assert.equal(jobs[1].percent, undefined)
  actions.pauseAll()
  assert.ok(jobs.every(t => t.pausing))
  actions.resumeAll()
  assert.ok(jobs.every(t => t.pausing === false))
  actions.cancelAll()
  assert.equal(store.fileTransfers.length, 0)
})

test('history keeps the latest snapshot first and clears independently of the queue', async () => {
  const job = { ...download('file'), fromFile: { size: 10 } }
  const store = { fileTransfers: [job], transferHistory: [] }
  const actions = await load('transfer-history', { store })
  actions.addTransferHistory(model.transferHistoryEntry(job, 9, { startTime: 2, size: 10, speed: '1KB/s' }))
  actions.addTransferHistory(model.transferHistoryEntry(download('failed'), 10, { error: 'missing' }))
  job.fromFile.size = 12
  const history = actions.getTransferHistory()
  assert.equal(history, store.transferHistory)
  assert.equal(history[0].error, 'missing')
  assert.equal(history[1].fromFile.size, 10)
  actions.clearTransferHistory()
  assert.equal(actions.getTransferHistory().length, 0)
  assert.equal(store.fileTransfers[0], job)
})
