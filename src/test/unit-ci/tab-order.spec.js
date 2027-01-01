const { test } = require('node:test')
const assert = require('node:assert/strict')

test('pinning only changes desktop display order and preserves order within each group', async () => {
  const { tabsInDisplayOrder } = await import('../../client/common/tab-order.ts')
  const tabs = [
    { id: 'a' },
    { id: 'b', isPinned: true },
    { id: 'c' },
    { id: 'd', isPinned: true }
  ]
  const ids = list => list.map(t => t.id)
  const desktop = tabsInDisplayOrder(tabs, false)
  assert.deepEqual(ids(desktop), ['b', 'd', 'a', 'c'])
  assert.equal(desktop[0], tabs[1])
  assert.equal(tabsInDisplayOrder(tabs, true), tabs)
  assert.deepEqual(ids(tabs), ['a', 'b', 'c', 'd'])
})
