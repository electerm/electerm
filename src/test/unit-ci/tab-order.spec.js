const { test } = require('node:test')
const assert = require('node:assert/strict')

test('pinning only changes desktop display order and preserves order within each group', async () => {
  const { tabsInDisplayOrder } = await import('../../client/common/tab-order.js')
  const tabs = [
    { id: 'a' },
    { id: 'b', isPinned: true },
    { id: 'c' },
    { id: 'd', isPinned: true }
  ]
  const ids = list => list.map(t => t.id)
  assert.deepEqual(ids(tabsInDisplayOrder(tabs, false)), ['b', 'd', 'a', 'c'])
  assert.deepEqual(ids(tabsInDisplayOrder(tabs, true)), ['a', 'b', 'c', 'd'])
  assert.deepEqual(ids(tabs), ['a', 'b', 'c', 'd'])
})
