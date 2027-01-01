const assert = require('node:assert/strict')
const { test } = require('node:test')
const load = require('../common/load-store-actions')
const model = require('../../client/models/transfer.ts')
const { fileActions } = require('../../client/common/constants/transfer.ts')

test('inserting a transfer unblocks the next operation and synchronous updates leave no observers', async t => {
  const autoRun = t.mock.fn(() => ({ start () {}, stop () {} }))
  const store = { fileTransfers: [] }
  const Queue = await load('../components/file-transfer/transfer-queue.tsx', { store }, {
    react: require('react'),
    '@electerm/manate': { autoRun, action: fn => fn },
    '../common/ref': { refsStatic: { add () {} } }
  })
  const queue = new Queue({})
  const first = { id: 4 }
  const second = { id: '4' }
  queue.addToQueue('insert', first)
  queue.addToQueue('insert', second)
  queue.addToQueue('update', first.id, { pausing: true })
  queue.addToQueue('moveTop', second.id)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(store.fileTransfers, [{ id: '4' }, { id: 4, pausing: true }])
  assert.equal(queue.processing, false)
  assert.equal(autoRun.mock.callCount(), 0)
  queue.addToQueue('delete', first.id)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(store.fileTransfers, [second])
  queue.componentWillUnmount()
})

test('bulk conflict decisions apply once to the current batch and leave other batches pending', async () => {
  const refsTransfers = new Map()
  const decisions = []
  const getTransferRef = transfer => refsTransfers.get(model.transferRefId(transfer))
  const Dialog = await load('../components/file-transfer/conflict-resolve.tsx', { translate: key => key }, {
    react: require('react'),
    '../../common/constants': { fileActions },
    '../../models/transfer.ts': model,
    '../common/ref': { refsStatic: { add () {} }, refsTransfers, getTransferRef }
  })
  for (const [action, policy] of [['skipAll', 'skip'], ['renameAll', 'rename'], ['mergeOrOverwriteAll', 'mergeOrOverwrite']]) {
    const dialog = new Dialog({})
    dialog.setState = (patch, cb) => { Object.assign(dialog.state, patch); cb?.() }
    decisions.length = 0
    refsTransfers.clear()
    const transfers = [1, 2, 3].map(id => ({ id, transferBatch: id === 3 ? 'two' : 'one' }))
    for (const transfer of transfers) {
      refsTransfers.set(model.transferRefId(transfer), {
        props: { transfer },
        onDecision: picked => decisions.push([transfer.id, picked])
      })
      dialog.addConflict(transfer)
      dialog.addConflict(transfer)
    }
    dialog.act(action)
    assert.deepEqual(decisions.sort(), [[1, policy], [2, policy]])
    assert.equal(getTransferRef(transfers[2]).resolvePolicy, undefined)
    assert.equal(dialog.state.transferToConfirm, transfers[2])
    dialog.act('skip')
    assert.deepEqual(decisions.at(-1), [3, 'skip'])
    assert.equal(dialog.activeTransferId, null)
  }
})
