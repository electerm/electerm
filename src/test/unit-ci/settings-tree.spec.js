const { test } = require('node:test')
const assert = require('node:assert/strict')

async function setup (t) {
  const { default: drop } = await import('../../client/components/setting-panel/on-tree-drop.ts')
  const groups = [
    { id: 'default', level: 1, bookmarkIds: [1, '1', 'tobedel'] },
    { id: 'other', level: 1, bookmarkIds: [] },
    { id: 7, level: 1, bookmarkIds: [] }
  ]
  global.window = {
    store: {
      bookmarks: groups[0].bookmarkIds.map(id => ({ id })),
      bookmarkGroups: groups
    }
  }
  t.after(() => { delete global.window })
  return { drop, groups }
}

test('bookmark moves retain numeric and string IDs and never consume placeholder-like IDs', async t => {
  const { drop, groups } = await setup(t)
  drop({
    dragNode: { key: 1, pos: '0-0-0' },
    node: { key: '1', pos: '0-0-1' },
    dropPosition: 2,
    dropToGap: true
  })
  assert.deepEqual(groups[0].bookmarkIds, ['1', 1, 'tobedel'])
  drop({
    dragNode: { key: 1, pos: '0-0-1' },
    node: { key: 'other', pos: '0-1' },
    dropPosition: 1,
    dropToGap: false
  })
  assert.deepEqual(groups[0].bookmarkIds, ['1', 'tobedel'])
  assert.deepEqual(groups[1].bookmarkIds, [1])
})

test('tree drops support legacy groups without child lists and keep the default at the root', async t => {
  const { drop, groups } = await setup(t)
  const node = { key: 'other', pos: '0-1' }
  const target = { node, dropPosition: 1, dropToGap: false }
  drop({ ...target, dragNode: { key: 'default', pos: '0-0' } })
  assert.equal(groups[0].level, 1)
  assert.equal(groups[1].bookmarkGroupIds, undefined)
  drop({ ...target, dragNode: { key: 7, pos: '0-2' } })
  assert.deepEqual(groups[1].bookmarkGroupIds, [7])
  assert.equal(groups[2].level, 2)
  drop({ ...target, dragNode: { key: 7, pos: '0-1-0' }, dropToGap: true, dropPosition: 0 })
  assert.deepEqual(groups.map(group => group.id), ['default', 7, 'other'])
  assert.equal(groups[1].level, 1)
  assert.deepEqual(groups[2].bookmarkGroupIds, [])
})
