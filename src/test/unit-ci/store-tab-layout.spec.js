const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')
const layout = require('../../client/common/constants/layout.ts')

test('leaving a single pane distributes tabs once and keeps the active tab visible', async () => {
  const store = {
    layout: 'c1',
    tabs: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, batch: 0 })),
    activeTabId: 'd',
    activeTabId0: 'd',
    config: { autoDistributeTabsWhenLayoutChange: true },
    focus () {}
  }
  const { paneCount } = await load.loadStoreModule('tab', { store }, { '../common/constants': layout })
  Object.assign(store, await load('tab-layout', { store }, {
    './tab.ts': { paneCount },
    '../common/constants/layout.ts': layout,
    '../common/safe-local-storage.ts': { setItem () {} },
    '../common/distribute-tabs.ts': require('../../client/common/distribute-tabs.ts')
  }))
  store.setLayout('c3')
  assert.deepEqual(store.tabs.map(t => t.batch), [0, 0, 1, 1, 2])
  assert.deepEqual([store.activeTabId0, store.activeTabId1, store.activeTabId2], ['a', 'd', 'e'])
  assert.equal(store.currentLayoutBatch, 1)
  store.setLayout('c2x2')
  assert.deepEqual(store.tabs.map(t => t.batch), [0, 0, 1, 1, 2])
  store.setLayout('c1')
  assert.deepEqual(store.tabs.map(t => t.batch), [0, 0, 0, 0, 0])
  assert.equal(store.activeTabId0, 'd')
  assert.equal(store.currentLayoutBatch, 0)
  store.layout = 'retired'
  store.setLayout('r2')
  assert.equal(store.layout, 'r2')
})

test('workspace startup ignores stale layouts and reopens only saved bookmarks in their panes', async () => {
  const calls = []
  const store = {
    layout: 'c2',
    tabs: [
      { batch: 0, srcId: 3, sshSftpSplitView: false, password: 'private' },
      { batch: 0, srcId: '3', sshSftpSplitView: true },
      { batch: 1, type: 'local' }
    ],
    workspaces: [{ id: 'old', name: 'Legacy' }],
    removeTabs: () => calls.push('close'),
    setLayout: layout => calls.push(layout),
    onSelectBookmark: (...args) => calls.push(args)
  }
  Object.assign(store, await load('workspace', { store }, {
    '../common/constants/layout.ts': layout
  }))
  store.loadWorkspace('old')
  store.loadWorkspaceState({ layout: 'toString', tabsByBatch: {} })
  store.loadWorkspaceState({ layout: 'c2', tabsByBatch: 'invalid' })
  assert.deepEqual(calls, [])
  const state = structuredClone(store.getCurrentWorkspaceState())
  assert.deepEqual(state.tabsByBatch, {
    0: [{ srcId: 3, sshSftpSplitView: false }, { srcId: '3', sshSftpSplitView: true }],
    1: []
  })
  state.tabsByBatch[1].push(null, { srcId: 'legacy' })
  store.loadWorkspaceState(state)
  assert.deepEqual(calls, ['close', 'c2', [3, 0, false], ['3', 0, true], ['legacy', 1, undefined]])
})

test('a password prompt clears the activity timer and blocks fresh data until cleared', async () => {
  const store = { tabs: [{ id: 'a' }], tabActivity: new Map() }
  const timers = new Set()
  const actions = await load('tab-activity', { store }, {
    '../common/uid.ts': () => 'test'
  }, {
    Date: { now: () => 10000 },
    setTimeout (fn, delay) {
      timers.add(delay)
      return delay
    },
    clearTimeout: id => timers.delete(id)
  })
  actions.notifyTabOnData('a', 9000)
  assert.ok(timers.has(3000))
  actions.notifyTabPasswordPrompt('a')
  actions.notifyTabOnData('a')
  assert.equal(store.tabActivity.get('a').type, 'password')
  assert.equal(timers.size, 0)
  actions.clearTabPasswordPrompt('a')
  actions.notifyTabOnData('closed')
  actions.notifyTabOnData('a', 6000)
  assert.equal(store.tabActivity.size, 0)
  actions.notifyTabOnData('a')
  assert.equal(store.tabActivity.get('a').type, 'feed')
})
