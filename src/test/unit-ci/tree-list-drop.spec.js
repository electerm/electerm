const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let groupDropRules
let resolveTreeDrop
let applyTreeDrop
let getRootBookmarkGroups
let toItems

before(async () => {
  const drop = await import('../../client/components/tree-list/tree-list-drop.js')
  groupDropRules = drop.groupDropRules
  resolveTreeDrop = drop.resolveTreeDrop
  applyTreeDrop = drop.applyTreeDrop
  const tree = await import('../../client/common/bookmark-group-tree.js')
  getRootBookmarkGroups = tree.getRootBookmarkGroups
  const init = await import('../../client/common/init-data.js')
  toItems = init.toItems
})

const group = (id, ownerId) => ({ id, ownerId, isGroup: true })
const bookmark = (id, ownerId) => ({ id, ownerId, isGroup: false })
const roots = groups => getRootBookmarkGroups(groups, ['default']).map(g => g.id)

function preview (groups, source, target, fraction) {
  const byId = new Map(groups.map(g => [g.id, g]))
  const rules = source?.isGroup ? groupDropRules(byId, source.id) : null
  return resolveTreeDrop(source, target, fraction, 'default', rules)
}

function move (groups, source, target, fraction, indicator) {
  const drop = preview(groups, source, target, fraction)
  assert.equal(drop?.position, indicator)
  assert.equal(applyTreeDrop(groups, drop), true)
}

describe('bookmark tree drop positions', () => {
  test('the top and bottom thirds insert before and after root groups', () => {
    const groups = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    move(groups, group('c'), group('b'), 0.3, 'before')
    assert.deepEqual(roots(groups), ['a', 'c', 'b'])
    move(groups, group('a'), group('b'), 0.7, 'after')
    assert.deepEqual(roots(groups), ['c', 'b', 'a'])
  })

  test('the middle third nests a whole subtree inside a group without a child list', () => {
    const a = { id: 'a', bookmarkGroupIds: ['x'] }
    const b = { id: 'b' }
    const groups = [a, b, { id: 'x' }]
    move(groups, group('a'), group('b'), 0.5, 'inside')
    assert.deepEqual(roots(groups), ['b'])
    assert.deepEqual(b.bookmarkGroupIds, ['a'])
    assert.deepEqual(a.bookmarkGroupIds, ['x'])
    assert.equal(a.level, 2)
  })

  test('either edge of a root promotes a subgroup and preserves its position on reload', () => {
    for (const [fraction, position, expected] of [
      [0.1, 'before', ['a', 'x', 'b']],
      [0.9, 'after', ['a', 'b', 'x']]
    ]) {
      const a = { id: 'a', bookmarkGroupIds: ['x'] }
      const x = { id: 'x', level: 2 }
      const groups = [x, a, { id: 'b' }]
      move(groups, group('x', 'a'), group('b'), fraction, position)
      assert.deepEqual(a.bookmarkGroupIds, [])
      assert.equal(x.level, 1)
      assert.deepEqual(roots(groups), expected)
      const order = groups.map(g => g.id)
      const rows = groups.map(({ id, ...rest }) => ({ _id: id, ...rest })).reverse()
      assert.deepEqual(roots(toItems(rows, order)), expected)
    }
  })

  test('nested edges reorder siblings or move between parents, and the middle nests deeper', () => {
    const a = { id: 'a', bookmarkGroupIds: ['x', 'y'] }
    const b = { id: 'b', bookmarkGroupIds: ['z'] }
    const z = { id: 'z' }
    const groups = [a, b, { id: 'x' }, { id: 'y' }, z]
    const children = a.bookmarkGroupIds
    move(groups, group('x', 'a'), group('y', 'a'), 0.9, 'after')
    assert.deepEqual(children, ['y', 'x'])
    move(groups, group('x', 'a'), group('z', 'b'), 0.1, 'before')
    assert.deepEqual(children, ['y'])
    assert.deepEqual(b.bookmarkGroupIds, ['x', 'z'])
    move(groups, group('x', 'b'), group('z', 'b'), 0.5, 'inside')
    assert.deepEqual(b.bookmarkGroupIds, ['z'])
    assert.deepEqual(z.bookmarkGroupIds, ['x'])
  })

  test('a root can move beside a nested target whose ancestor has a similar ID', () => {
    const parent = { id: 'ab', bookmarkGroupIds: ['x'] }
    const groups = [parent, { id: 'x' }, { id: 'a' }]
    move(groups, group('a'), group('x', 'ab'), 0.9, 'after')
    assert.deepEqual(roots(groups), ['ab'])
    assert.deepEqual(parent.bookmarkGroupIds, ['x', 'a'])
  })

  test('invalid drops have no indicator, while default can still reorder at root', () => {
    const tree = [{ id: 'a', bookmarkGroupIds: ['b'] }, { id: 'b', bookmarkGroupIds: ['c'] }, { id: 'c' }]
    for (const [source, target, fraction] of [
      [null, group('a'), 0.1],
      [group('a'), group('a'), 0.5],
      [group('a'), group('c', 'b'), 0.9],
      [group('a'), group('b', 'a'), 0.5],
      [group('a'), bookmark('x', 'b'), 0.5],
      [group('default'), group('a'), 0.5],
      [group('default'), group('x', 'a'), 0.1]
    ]) {
      assert.equal(preview(tree, source, target, fraction), null)
    }
    const groups = [{ id: 'default' }, { id: 'a' }]
    move(groups, group('default'), group('a'), 0.9, 'after')
    assert.deepEqual(roots(groups), ['a', 'default'])
  })

  test('imported IDs and hidden paths cannot bypass cycle protection', () => {
    const groups = [
      { id: 'a', bookmarkGroupIds: ['db'] },
      { id: 'dev#us', bookmarkGroupIds: ['db'] },
      { id: 'db', bookmarkGroupIds: [0] },
      { id: 0 }
    ]
    // db is rendered under a. Inserting dev#us before db would make its
    // hidden reference win, rendering db inside dev#us instead of beside it.
    assert.equal(preview(groups, group('dev#us'), group('db', 'a'), 0.1), null)
    assert.equal(preview(groups, group('dev#us'), group('db', 'a'), 0.5), null)
    assert.equal(preview(groups, group('dev#us'), group(0, 'db'), 0.9), null)
    groups.push({ id: 'other' })
    move(groups, group('other'), group(0, 'db'), 0.1, 'before')
    assert.deepEqual(groups[2].bookmarkGroupIds, ['other', 0])
    move(groups, group('other', 'db'), group(0, 'db'), 0.5, 'inside')
    assert.deepEqual(groups[3].bookmarkGroupIds, ['other'])
  })

  test('moving a group with multiple parents leaves exactly one placement', () => {
    for (const fraction of [0.5, 0.9]) {
      const a = { id: 'a', bookmarkGroupIds: ['x'] }
      const b = { id: 'b', bookmarkGroupIds: ['x', 'y'] }
      const groups = [a, b, { id: 'x' }, { id: 'y' }]
      move(groups, group('x', 'a'), group('b'), fraction, fraction === 0.5 ? 'inside' : 'after')
      assert.deepEqual(a.bookmarkGroupIds, [])
      assert.deepEqual(b.bookmarkGroupIds, fraction === 0.5 ? ['y', 'x'] : ['y'])
      assert.deepEqual(roots(groups), fraction === 0.5 ? ['a', 'b'] : ['a', 'b', 'x'])
    }
  })

  test('a root promoted from a cycle has no sortable edges until the cycle is broken', () => {
    const a = { id: 'a', bookmarkGroupIds: ['b'] }
    const b = { id: 'b', bookmarkGroupIds: ['a'] }
    const groups = [a, b, { id: 'c' }]
    assert.deepEqual(roots(groups), ['c', 'a'])
    assert.equal(preview(groups, group('c'), group('a'), 0.9), null)
    assert.equal(preview(groups, group('c'), group('a'), 0.1), null)
    move(groups, group('a'), group('c'), 0.1, 'before')
    assert.deepEqual(roots(groups), ['a', 'c'])
    assert.deepEqual(b.bookmarkGroupIds, [])
    move(groups, group('c'), group('a'), 0.1, 'before')
    assert.deepEqual(roots(groups), ['c', 'a'])
  })

  test('a vanished target never detaches the source', () => {
    const groups = [{ id: 'a', bookmarkGroupIds: ['x'] }, { id: 'x' }]
    const original = structuredClone(groups)
    for (const target of [group('missing'), group('missing', 'a')]) {
      const drop = preview(groups, group('x', 'a'), target, 0.1)
      assert.equal(applyTreeDrop(groups, drop), false)
      assert.deepEqual(groups, original)
    }
  })

  test('a bookmark shared by imported groups moves once to the indicated position', () => {
    for (const [target, position, expected] of [
      [group('b'), 'inside', ['y', 'x']],
      [bookmark('y', 'b'), 'before', ['x', 'y']]
    ]) {
      const a = { id: 'a', bookmarkIds: ['x'] }
      const b = { id: 'b', bookmarkIds: ['y', 'x'] }
      const c = { id: 'c', bookmarkIds: ['x', 'z'] }
      move([a, c, b], bookmark('x', 'a'), target, 0.1, position)
      assert.deepEqual(a.bookmarkIds, [])
      assert.deepEqual(c.bookmarkIds, ['z'])
      assert.deepEqual(b.bookmarkIds, expected)
    }
  })

  test('bookmarks keep half-row reordering and always move inside a group', () => {
    const a = { id: 'a', bookmarkIds: ['x', 'y'] }
    const b = { id: 'b' }
    const groups = [a, b]
    move(groups, bookmark('x', 'a'), bookmark('y', 'a'), 0.55, 'after')
    assert.deepEqual(a.bookmarkIds, ['y', 'x'])
    move(groups, bookmark('x', 'a'), group('b'), 0.1, 'inside')
    assert.deepEqual(a.bookmarkIds, ['y'])
    assert.deepEqual(b.bookmarkIds, ['x'])
  })
})
