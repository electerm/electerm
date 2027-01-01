const { test } = require('node:test')
const assert = require('node:assert/strict')
const manate = require('@electerm/manate')
const load = require('../common/load-store-actions')

test('commands blocked by a move are not counted, and the oldest entries expire together', async () => {
  const store = { terminalCommandHistory: [], runQuickCommand: () => false }
  let id = 0
  Object.assign(store, await load('command-history', { store }, {
    '@electerm/manate': manate,
    '../common/uid': () => String(++id)
  }))
  store.runCmdFromHistory('pwd')
  store.addCmdHistory('   ')
  assert.equal(store.terminalCommandHistory.length, 0)
  store.runQuickCommand = () => {}
  store.runCmdFromHistory('pwd')
  store.addCmdHistory('pwd', 'aiCmdHistory')
  assert.equal(store.terminalCommandHistory[0].count, 2)
  for (let i = 0; i < 200; i++) store.addCmdHistory(String(i))
  assert.equal(store.terminalCommandHistory.length, 181)
  assert.equal(store.terminalCommandHistory[0].cmd, '19')
  store.deleteCmdHistory('19')
  assert.equal(store.terminalCommandHistory.length, 180)
  store.clearAllCmdHistory()
  assert.equal(store.terminalCommandHistory.length, 0)
})

test('batch selection keeps a live target and records distinct commands up to the limit', async t => {
  const store = manate.manage({
    activeTabId: 'one',
    tabs: [{ id: 'one' }, { id: 'two' }],
    _batchInputSelectedTabIds: new Set(['removed']),
    batchInputs: []
  })
  const persisted = new Map()
  const sent = []
  const targets = new Map([['one', { batchInput: cmd => sent.push(cmd) }]])
  Object.assign(store, await load('batch-input-history', { store }, {
    '@electerm/manate': manate,
    'json-deep-copy': value => [...value],
    'lodash-es': { uniq: values => [...new Set(values)] },
    '../common/constants': { maxBatchInput: 2, batchInputLsKey: 'batch' },
    '../common/safe-local-storage': { setItemJSON: (key, items) => persisted.set(key, [...items]) },
    './quick-command': { getBatchTerminals: ids => ids.includes('removed') ? undefined : targets }
  }, { Set }))
  // Observe the same selection as the footer, including replacement and clear().
  const selections = []
  const watch = manate.autoRun(() => selections.push([...store._batchInputSelectedTabIds]))
  watch.start()
  t.after(() => watch.stop())
  store.filterBatchInputSelectedTabIds()
  assert.deepEqual([...store._batchInputSelectedTabIds], ['one'])
  store.onSelectBatchInputSelectedTabId('one')
  assert.deepEqual([...store._batchInputSelectedTabIds], ['one'])
  store.selectAllBatchInputTabs()
  assert.deepEqual([...store._batchInputSelectedTabIds], ['one', 'two'])
  store.selectNoneBatchInputTabs()
  assert.deepEqual([...store._batchInputSelectedTabIds], ['one'])
  assert.deepEqual(selections, [['removed'], ['one'], ['one', 'two'], ['one']])
  assert.equal(store.runBatchInput('date', ['one', 'removed']), false)
  assert.equal(store.runBatchInput('pwd', ['one']), true)
  assert.deepEqual(sent, ['pwd'])
  for (const cmd of ['ls', 'pwd', 'ls', 'date']) store.addBatchInput(cmd)
  assert.deepEqual(persisted.get('batch'), ['pwd', 'date'])
  store.clearBatchInput()
  assert.deepEqual(persisted.get('batch'), [])
})
