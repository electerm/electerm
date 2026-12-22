const { test } = require('node:test')
const assert = require('node:assert/strict')

test('group moves keep descendants, reject cycles and permit returning to root', async () => {
  const { saveGroup, groupOptions } = await import('../../client/components/tree-list/group-options.js')
  const groups = [
    { id: 'default', title: 'Default' },
    { id: 'a', title: 'A', bookmarkGroupIds: ['b'] },
    { id: 'b', title: 'B', bookmarkGroupIds: ['c'] },
    { id: 'c', title: 'C', bookmarkIds: ['server'] }
  ]
  const save = (id, parentId, title = 'New') => saveGroup(groups, { id, parentId, title, color: '#00aadd', icon: 'builtin:server', creating: false }, 'default')
  const before = JSON.stringify(groups)
  assert.equal(save('a', 'c'), 'invalid')
  assert.equal(save('default', 'a'), 'invalid')
  assert.equal(save('b', 'deleted'), 'invalid')
  assert.equal(save('b', null, 'A'), 'duplicate')
  assert.equal(JSON.stringify(groups), before)
  assert.deepEqual(groupOptions(groups, 'b', 'default').map(o => o.value), ['default', 'a'])
  assert.equal(save('b', 'default'), undefined)
  assert.deepEqual(groups[1].bookmarkGroupIds, [])
  assert.deepEqual(groups[0].bookmarkGroupIds, ['b'])
  assert.equal(groupOptions(groups, null, 'default').find(o => o.value === 'c').label, 'Default / New / C')
  assert.equal(save('b', null), undefined)
  assert.deepEqual(groups[0].bookmarkGroupIds, [])
  assert.deepEqual(groups[2].bookmarkGroupIds, ['c'])
  assert.deepEqual(groups[3].bookmarkIds, ['server'])
  assert.equal(groups[2].color, '#00aadd')
  assert.equal(groups[2].icon, 'builtin:server')
})
