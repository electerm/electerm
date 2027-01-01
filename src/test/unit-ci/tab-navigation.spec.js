const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  adjacentTab, paneCount, resolveTabBatch, selectionAfterRemoval, tabsToClose
} = require('../../client/models/tab-navigation.ts')

test('pane selection accepts numeric strings and bounds both the requested and fallback pane', () => {
  assert.equal(paneCount('c2x2'), 4)
  assert.equal(paneCount('toString'), 1)
  assert.equal(resolveTabBatch('c2x2', '3', 0), 3)
  assert.equal(resolveTabBatch('r2', 0, 1), 0)
  for (const requested of [undefined, -1, 0.5, '2', 'invalid', Infinity]) {
    assert.equal(resolveTabBatch('r2', requested, 1), 1)
    assert.equal(resolveTabBatch('r2', requested, 2), 0)
  }
  assert.equal(resolveTabBatch('retired', 1, 1), 0)
})

test('shortcuts wrap in both directions within one pane and skip missing or solitary tabs', () => {
  const a = { id: 'a', batch: 0 }
  const b = { id: 'b', batch: 1 }
  const c = { id: 'c', batch: 0, isPinned: true }
  const d = { id: 'd', batch: 0 }
  const tabs = Object.freeze([a, b, c, d])
  assert.equal(adjacentTab(tabs, 'a', 1), c)
  assert.equal(adjacentTab(tabs, 'c', -1), a)
  assert.equal(adjacentTab(tabs, 'a', -1), d)
  assert.equal(adjacentTab(tabs, 'd', 1), a)
  assert.equal(adjacentTab(tabs, 'b', 1), undefined)
  assert.equal(adjacentTab(tabs, 'missing', -1), undefined)
})

test('closing to the right respects desktop pinning and stays in the target pane', () => {
  const a = { id: 'a', batch: 0 }
  const b = { id: 'b', batch: 1 }
  const c = { id: 'c', batch: 0, isPinned: true }
  const d = { id: 'd', batch: 0 }
  const tabs = Object.freeze([a, b, c, d])
  assert.deepEqual(tabsToClose(tabs, 'c', 'right', false), [a, d])
  assert.deepEqual(tabsToClose(tabs, 'c', 'right', true), [d])
  assert.deepEqual(tabsToClose(tabs, 'a', 'other', false), [c, d])
  assert.equal(tabsToClose(tabs, 'missing', 'other', false), undefined)
})

test('removing tabs repairs only missing selections and keeps the first newest tab on ties', () => {
  const remaining = [
    { id: 'visible', batch: 0, tabCount: 1 },
    { id: 'hidden', batch: 0, tabCount: 4 },
    { id: 'old', batch: 1, tabCount: 2 },
    { id: 'new', batch: 1, tabCount: 3 },
    { id: 'tied', batch: 1, tabCount: 3 }
  ]
  const selection = { activeId: 'gone', currentBatch: 1, paneIds: Object.freeze(['visible', 'gone', undefined]) }
  assert.deepEqual(selectionAfterRemoval(remaining, ['gone'], selection), {
    updates: [{ batch: 1, id: 'new' }, { batch: 2, id: '' }],
    activeRemoved: true,
    nextBatch: 1
  })
  const inactive = selectionAfterRemoval(remaining, ['gone'], { ...selection, activeId: 'visible', currentBatch: 0 })
  assert.equal(inactive.activeRemoved, false)
})

test('focus falls back to the first remaining pane and clears when no tabs survive', () => {
  const selection = { activeId: 'gone', currentBatch: 0, paneIds: ['gone', 'b', 'c'] }
  const remaining = [{ id: 'c', batch: 2, tabCount: 1 }, { id: 'b', batch: 1, tabCount: 2 }]
  assert.deepEqual(selectionAfterRemoval(remaining, ['gone'], selection), {
    updates: [{ batch: 0, id: '' }],
    activeRemoved: true,
    nextBatch: 2
  })
  assert.deepEqual(selectionAfterRemoval([], ['gone', 'b', 'c'], selection), {
    updates: [{ batch: 0, id: '' }, { batch: 1, id: '' }, { batch: 2, id: '' }],
    activeRemoved: true,
    nextBatch: undefined
  })
})
