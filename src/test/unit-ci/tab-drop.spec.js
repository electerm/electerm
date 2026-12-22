const { test } = require('node:test')
const assert = require('node:assert/strict')

async function fixture (t) {
  const { startTabDrag, dropTab } = await import('../../client/components/tabs/on-tab-drop.js')
  const tabs = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, batch: i === 3 ? 1 : 0 }))
  const store = {
    tabs,
    activeTabId0: 'a',
    activeTabId1: 'd',
    activeTabId: 'd',
    focus: t.mock.fn(),
    clickTab (id, batch) {
      this.activeTabId = id
      this.currentLayoutBatch = batch
      this['activeTabId' + batch] = id
    }
  }
  global.window = { store }
  t.after(() => { delete global.window })
  const data = new Map()
  const event = {
    dataTransfer: { setData: data.set.bind(data), getData: data.get.bind(data) },
    preventDefault () {},
    currentTarget: { getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 100 }) },
    clientX: 10,
    clientY: 90
  }
  startTabDrag(event, tabs[0])
  return { store, event, dropTab, ids: () => tabs.map(tab => tab.id).join('') }
}

test('phone session titles reorder vertically without selecting or focusing a tab', async t => {
  const { store, event, dropTab, ids } = await fixture(t)
  dropTab(event, 0, store.tabs[2])
  assert.equal(ids(), 'bcad')
  assert.equal(store.activeTabId0, 'a')
  assert.equal(store.focus.mock.callCount(), 0)
  event.clientY = 5
  dropTab(event, 0, store.tabs[0])
  assert.equal(ids(), 'abcd')
})

test('desktop tab drops use the horizontal half and maintain active tabs across panes', async t => {
  const { store, event, dropTab, ids } = await fixture(t)
  dropTab(event, 0, store.tabs[2], true)
  assert.equal(ids(), 'bacd')
  assert.equal(store.focus.mock.callCount(), 1)
  event.clientX = 90
  dropTab(event, 1, store.tabs[3], true)
  assert.equal(ids(), 'bcda')
  assert.equal(store.activeTabId0, 'b')
  assert.equal(store.activeTabId1, 'a')
  assert.equal(store.tabs[3].batch, 1)
})

test('pane drops ignore stale, malformed and file payloads', async t => {
  const { store, event, dropTab } = await fixture(t)
  dropTab(event, 1)
  assert.equal(store.activeTabId1, 'a')
  dropTab(event, 0)
  event.dataTransfer.setData('fromTab', '{')
  dropTab(event, 0)
  event.dataTransfer.setData('fromTab', '')
  event.dataTransfer.setData('fromFile', '{"id":"a","batch":1}')
  dropTab(event, 0)
  assert.equal(store.tabs[0].batch, 1)
})

test('moving the last tab onto the focused pane keeps commands on a visible session', async t => {
  const { store, event, dropTab } = await fixture(t)
  store.tabs.splice(1, 2)
  dropTab(event, 1)
  assert.equal(store.activeTabId0, '')
  assert.equal(store.activeTabId1, 'a')
  assert.equal(store.activeTabId, 'a')
  assert.equal(store.currentLayoutBatch, 1)
})
