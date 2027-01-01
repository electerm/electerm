const { test } = require('node:test')
const assert = require('node:assert/strict')
const { autoRun, manage } = require('@electerm/manate')

async function setup (t) {
  const { TabSwitcher } = await import('../../client/components/shortcuts/tab-switcher.ts')
  const switcher = new TabSwitcher()
  const store = manage({
    tabs: ['a', 'b', 'c', 'd'].map(id => ({ id, batch: 0 })),
    _config: { tabSwitchingOrder: 'mru' },
    layout: 'c2',
    activeTabId: 'a',
    clickTab (id, batch) {
      assert.ok(this.tabs.some(tab => tab.id === id && tab.batch === batch))
      this.activeTabId = id
    }
  })
  const watch = autoRun(() => switcher.sync(store))
  watch.start()
  t.after(() => watch.stop())
  function step (direction = 1, event = { ctrlKey: true }) {
    switcher.step(store, direction, event)
    return store.activeTabId
  }
  return { store, switcher, step }
}

test('restored tabs remain reachable and a rebound shortcut commits on its own modifier', async t => {
  const { switcher, step } = await setup(t)
  const alt = { altKey: true }
  assert.equal(step(-1, alt), 'd')
  switcher.keyUp(alt)
  assert.equal(step(-1, alt), 'c')
  switcher.keyUp({})
  assert.equal(step(), 'a')
  assert.equal(step(), 'b')
  assert.equal(step(), 'd')
  assert.equal(step(), 'c')
})

test('starting in reverse uses the modifier shared by both custom shortcuts', async t => {
  const { store, switcher, step } = await setup(t)
  store._config.shortcuts = {
    app_nextTab_shortcut: 'alt+j',
    app_prevTab_shortcut: 'ctrl+alt+j'
  }
  const reverse = { ctrlKey: true, altKey: true }
  const forward = { altKey: true }
  assert.equal(step(-1, reverse), 'd')
  assert.equal(step(-1, reverse), 'c')
  switcher.keyUp(forward)
  assert.equal(step(1, forward), 'd')
  switcher.keyUp({})
  assert.equal(step(1, forward), 'a')
})

test('a separate Shift shortcut does not change when Ctrl+Tab commits', async t => {
  const { store, switcher, step } = await setup(t)
  store._config.shortcuts = { app_nextTab_shortcut: 'ctrl+tab,alt+shift+j' }
  const reverse = { type: 'keydown', code: 'Tab', ctrlKey: true, shiftKey: true }
  assert.equal(step(-1, reverse), 'd')
  assert.equal(step(-1, reverse), 'c')
  switcher.keyUp({ ctrlKey: true })
  assert.equal(step(), 'd')
  assert.equal(step(-1, reverse), 'c')
  switcher.keyUp({ shiftKey: true })
  assert.equal(step(), 'a')
})

test('only a connection change in the preview ends a cycle', async t => {
  const { store, step } = await setup(t)
  const [, b, c, d] = store.tabs
  b.status = 'processing'
  c.status = 'error'
  assert.equal(step(), 'b')
  b.status = 'success'
  d.status = 'error'
  assert.equal(step(), 'c')
  assert.equal(step(), 'd')
  assert.equal(step(-1), 'c')
  assert.equal(step(-1), 'b')
  b.status = 'error'
  assert.equal(step(), 'a')
  assert.equal(step(), 'c')
  c.status = 'processing'
  assert.equal(step(), 'b')
})

test('a cycle skips closed, moved and reloaded background tabs', async t => {
  const { store, switcher, step } = await setup(t)
  assert.equal(step(), 'b')
  store.tabs.splice(2, 1)
  store.tabs[2].batch = 1
  assert.equal(step(), 'a')
  store.tabs[1].id = 'new-b'
  assert.equal(step(), 'a')
  switcher.finish()
  assert.equal(step(), 'new-b')
  store.tabs.splice(1, 1)
  store.activeTabId = 'a'
  assert.equal(step(), 'a')
})

test('changing focus ends traversal and keeps independent pane histories', async t => {
  const { store, step } = await setup(t)
  store.tabs.push({ id: 'x', batch: 1 }, { id: 'y', batch: 1 })
  store.clickTab('x', 1)
  store.clickTab('y', 1)
  store.clickTab('c', 0)
  store.clickTab('a', 0)
  assert.equal(step(), 'c')
  store.clickTab('y', 1)
  assert.equal(step(), 'x')
  store.clickTab('c', 0)
  assert.equal(step(), 'a')
  store.layout = 'c3'
  assert.equal(step(), 'c')
  store._config.tabSwitchingOrder = 'sequential'
  store._config.tabSwitchingOrder = 'mru'
  assert.equal(step(), 'a')
})
