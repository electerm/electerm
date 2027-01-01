const { test } = require('node:test')
const assert = require('node:assert/strict')

test('the drop indicator switches sides only past the midpoint and clears both edges', async () => {
  const { isDropAfterHalf, setDropIndicator, clearDropIndicator } = await import('../../client/common/drop-position.ts')
  const classes = new Set(['tab'])
  const el = {
    classList: {
      add: name => classes.add(name),
      remove: (...names) => names.forEach(name => classes.delete(name))
    },
    getBoundingClientRect: () => ({ left: 10, top: 8, width: 60, height: 30 })
  }
  const pointer = { clientX: 40, clientY: 24 }
  setDropIndicator(el, isDropAfterHalf(pointer, el, true))
  assert.deepEqual([...classes], ['tab', 'dnd-before'])
  setDropIndicator(el, isDropAfterHalf(pointer, el))
  assert.deepEqual([...classes], ['tab', 'dnd-after'])
  clearDropIndicator(el)
  assert.deepEqual([...classes], ['tab'])
  assert.equal(isDropAfterHalf(pointer, null), false)
})

async function fixture (t) {
  const { startTabDrag, endTabDrag, dropTab } = await import('../../client/components/tabs/on-tab-drop.ts')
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
    dataTransfer: { setData: data.set.bind(data), getData: data.get.bind(data), clearData: data.clear.bind(data) },
    preventDefault () {},
    currentTarget: { getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 100 }) },
    clientX: 10,
    clientY: 90
  }
  startTabDrag(event, tabs[0])
  return { store, event, endTabDrag, dropTab, ids: () => tabs.map(tab => tab.id).join('') }
}

test('session list and tab strip drags detach at the pointer only for unaccepted desktop drops outside', async t => {
  const { store, event, endTabDrag } = await fixture(t)
  Object.assign(window, { screenX: 0, screenY: 0, outerWidth: 800, outerHeight: 600, et: { isWebApp: false } })
  store.moveTabToNewWindow = t.mock.fn()
  Object.assign(event, { screenX: -10, screenY: 250 })
  event.dataTransfer.dropEffect = 'none'
  await endTabDrag(event, store.tabs[0])
  assert.equal(event.dataTransfer.getData('fromTab'), undefined)
  assert.deepEqual(store.moveTabToNewWindow.mock.calls[0].arguments, ['a', { x: -10, y: 250 }])

  event.screenX = 100
  await endTabDrag(event, store.tabs[0])
  event.screenX = -10
  event.dataTransfer.dropEffect = 'move'
  await endTabDrag(event, store.tabs[0])
  window.et.isWebApp = true
  event.dataTransfer.dropEffect = 'none'
  await endTabDrag(event, store.tabs[0])
  assert.equal(store.moveTabToNewWindow.mock.callCount(), 1)
})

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

test('a pinned preview and its drop share the same anchor past the pin boundary', async t => {
  const { dragOverStrip } = await import('../../client/components/tabs/tab-strip-drag.ts')
  const { startTabDrag } = await import('../../client/components/tabs/on-tab-drop.ts')
  const { store, event, ids } = await fixture(t)
  store.tabs[0].isPinned = store.tabs[1].isPinned = true
  event.dataTransfer.clearData()
  startTabDrag(event, store.tabs[0])
  assert.equal(event.dataTransfer.getData('fromTab'), undefined)
  assert.deepEqual(JSON.parse(event.dataTransfer.getData('fromPinnedTab')), { id: 'a', batch: 0 })
  event.dataTransfer.types = ['frompinnedtab']
  const style = () => ({ removeProperty (name) { delete this[name] } })
  const tabs = store.tabs.slice(0, 3).map(({ id, isPinned }, i) => ({
    dataset: { id },
    style: style(),
    offsetLeft: i * 100,
    offsetWidth: 99,
    hasAttribute: key => key === 'data-pinned' ? !!isPinned : key === 'data-dragging' && id === 'a'
  }))
  const row = {
    dataset: {},
    style: style(),
    hasAttribute: key => key === 'data-preview' && row.dataset.preview !== undefined,
    querySelectorAll: () => tabs,
    getBoundingClientRect: () => ({ left: 20 })
  }
  Object.assign(event, { type: 'dragover', clientX: 300 })
  dragOverStrip(event, row, 0)
  assert.equal(row.dataset.preview, '2')
  assert.deepEqual(tabs.map(t => t.style.transform), ['translateX(100px)', 'translateX(-100px)', undefined])
  assert.equal(ids(), 'abcd')
  event.type = 'drop'
  dragOverStrip(event, row, 0)
  assert.equal(ids(), 'bacd')
  assert.deepEqual(row.dataset, {})
  assert.ok(tabs.every(t => !t.style.transform))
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

test('invalid drag fields cannot move a local tab or request a transfer', async t => {
  const { store, event, dropTab } = await fixture(t)
  window.pre = { windowSlot: 0, runGlobalAsync: t.mock.fn() }
  for (const payload of [
    { id: 'a', batch: 0, slot: '2', dragId: 'drag' },
    { id: 'a', batch: 0, slot: 2, dragId: 1 },
    { id: 'a', batch: '0' },
    { id: 1, batch: 0, slot: 2, dragId: 'drag' },
    null
  ]) {
    event.dataTransfer.setData('fromTab', JSON.stringify(payload))
    dropTab(event, 1)
  }
  dropTab({ ...event, dataTransfer: null })
  assert.equal(store.tabs[0].batch, 0)
  assert.equal(window.pre.runGlobalAsync.mock.callCount(), 0)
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

test('cross-window drops request one transfer at the chosen anchor and reject replay', async t => {
  const { startTabDrag, onTabDropRequest } = await import('../../client/components/tabs/on-tab-drop.ts')
  const { store, event, endTabDrag, dropTab, ids } = await fixture(t)
  const offer = { tab: { id: 'moved' } }
  const pre = { windowSlot: 0, runGlobalAsync: t.mock.fn(async () => offer) }
  Object.assign(window, { pre, crypto: globalThis.crypto })
  store.moveTabToWindow = t.mock.fn()
  store.receiveTab = t.mock.fn()
  startTabDrag(event, { ...store.tabs[0], password: 'private' })
  const payload = JSON.parse(event.dataTransfer.getData('fromTab'))
  assert.ok(payload.dragId)
  assert.deepEqual(Object.keys(payload).sort(), ['batch', 'dragId', 'id', 'slot'])
  pre.windowSlot = 1
  event.clientX = 80
  await dropTab({ ...event, nativeEvent: event }, 1, store.tabs[3], true)
  await dropTab({ ...event, nativeEvent: event }, 1)
  await dropTab(event)
  assert.deepEqual(pre.runGlobalAsync.mock.calls.map(c => c.arguments), [['requestTabDrop', 0, payload.dragId]])
  assert.deepEqual(store.receiveTab.mock.calls[0].arguments, [offer, 1, 'd', true])
  assert.equal(ids(), 'abcd')

  pre.windowSlot = 0
  event.dataTransfer.dropEffect = 'move'
  endTabDrag(event, store.tabs[0])
  for (const dragId of ['wrong', payload.dragId, payload.dragId]) {
    await onTabDropRequest(null, { dragId, ticket: 'ticket' })
  }
  assert.deepEqual(store.moveTabToWindow.mock.calls.map(c => c.arguments), [['a', 'ticket']])
  assert.equal(pre.runGlobalAsync.mock.callCount(), 3)
})

test('document-wide drops only accept tabs from other windows', async t => {
  const { store, event, dropTab } = await fixture(t)
  store.currentLayoutBatch = 1
  dropTab(event)
  assert.equal(store.tabs[0].batch, 0)
  window.pre = { windowSlot: 0, runGlobalAsync: async () => 'offer' }
  store.receiveTab = t.mock.fn()
  event.dataTransfer.setData('fromTab', JSON.stringify({ id: 'other', slot: 2, dragId: 'drag' }))
  await dropTab(event)
  assert.deepEqual(store.receiveTab.mock.calls[0].arguments, ['offer', 1, undefined, false])
})
