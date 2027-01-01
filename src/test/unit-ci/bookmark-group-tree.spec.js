const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let getRootBookmarkGroups
let mapBookmarkGroupTree
let findBookmarkGroupParent
let getGroupBookmarkIds
let buildVisibleTreeRows
let getRowKey

before(async () => {
  const mod = await import('../../client/common/bookmark-group-tree.ts')
  getRootBookmarkGroups = mod.getRootBookmarkGroups
  mapBookmarkGroupTree = mod.mapBookmarkGroupTree
  findBookmarkGroupParent = mod.findBookmarkGroupParent
  getGroupBookmarkIds = mod.getGroupBookmarkIds
  const rows = await import('../../client/components/tree-list/tree-list-rows.ts')
  buildVisibleTreeRows = rows.buildVisibleTreeRows
  getRowKey = rows.getRowKey
})

// a group as it arrives from an import: `level` is simply absent
const group = (id, extra = {}) => ({ id, title: id, bookmarkIds: [], ...extra })

const rootIds = groups => getRootBookmarkGroups(groups, ['default']).map(g => g.id)

// depth-first ids of a mapped tree, so a duplicate placement is visible
const flatIds = nodes => nodes.reduce((acc, node) => [
  ...acc,
  node.id,
  ...flatIds(node.children || [])
], [])

describe('bookmark group roots', () => {
  test('derives roots from parent references, not from the optional level field', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B'),
      group('C', { bookmarkGroupIds: ['D'] }),
      group('D')
    ]
    // B and D carry no level, and used to be treated as roots as well, which
    // rendered them twice
    assert.deepStrictEqual(rootIds(groups), ['default', 'A', 'C'])
  })

  test('a nested group carrying a stale level is still not a root', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B', { level: 1 })
    ]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('default stays a root even when another group references it', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['default'] })
    ]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('keeps the order the user arranged the roots in', () => {
    const groups = [group('C'), group('default'), group('A')]
    assert.deepStrictEqual(rootIds(groups), ['C', 'default', 'A'])
  })

  test('promotes a group whose parent is gone instead of hiding it', () => {
    // what onDrop leaves behind when a nested group is moved out
    const groups = [group('default'), group('A', { level: 2 })]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('promotes the outermost group of an unreachable cluster, keeping the rest nested', () => {
    // A <-> X is a cycle nothing points at, and B belongs to A
    const groups = [
      group('default'),
      group('B'),
      group('A', { bookmarkGroupIds: ['B', 'X'] }),
      group('X', { bookmarkGroupIds: ['A'] })
    ]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('promotion does not depend on the order the groups arrive in', () => {
    const shape = () => [
      group('A', { bookmarkGroupIds: ['B', 'X'] }),
      group('X', { bookmarkGroupIds: ['A'] }),
      group('B')
    ]
    // both orders must keep B nested under A. Promoting whichever group came
    // first in the array used to flatten the cluster in one of the two orders.
    assert.deepStrictEqual(rootIds([group('default'), ...shape()]), ['default', 'A'])
    assert.deepStrictEqual(rootIds([...shape(), group('default')]), ['default', 'A'])
  })

  test('a self-referencing group terminates and stays reachable', () => {
    const groups = [group('default'), group('A', { bookmarkGroupIds: ['A'] })]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('a cycle below a real root does not add another root', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B', { bookmarkGroupIds: ['A'] })
    ]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('dangling child ids are ignored', () => {
    const groups = [group('default'), group('A', { bookmarkGroupIds: ['ghost'] })]
    assert.deepStrictEqual(rootIds(groups), ['default', 'A'])
  })

  test('an empty or missing list yields no roots', () => {
    assert.deepStrictEqual(getRootBookmarkGroups(), [])
    assert.deepStrictEqual(getRootBookmarkGroups([]), [])
  })
})

describe('mapBookmarkGroupTree', () => {
  const mapper = {
    mapGroup: (g, children) => ({ id: g.id, children })
  }

  test('places every group exactly once', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B')
    ]
    const nodes = mapBookmarkGroupTree(groups, mapper)
    assert.deepStrictEqual(flatIds(nodes), ['default', 'A', 'B'])
  })

  test('interleaves bookmark leaves after the child groups', () => {
    const groups = [
      group('default', { bookmarkGroupIds: ['B'], bookmarkIds: ['b1', 'b2'] }),
      group('B', { bookmarkIds: ['b3'] })
    ]
    const nodes = mapBookmarkGroupTree(groups, {
      ...mapper,
      mapBookmark: id => ({ id, isBookmark: true })
    })
    assert.deepStrictEqual(nodes[0].children.map(n => n.id), ['B', 'b1', 'b2'])
    assert.deepStrictEqual(nodes[0].children[0].children.map(n => n.id), ['b3'])
  })

  test('a group referenced by two parents is placed under the first one only', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['X'] }),
      group('B', { bookmarkGroupIds: ['X'] }),
      group('X')
    ]
    const nodes = mapBookmarkGroupTree(groups, mapper)
    assert.deepStrictEqual(flatIds(nodes), ['default', 'A', 'X', 'B'])
  })

  test('the nodes are safe to use as keys: no group appears twice', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B', 'X'] }),
      group('X', { bookmarkGroupIds: ['A'] }),
      group('B')
    ]
    const ids = flatIds(mapBookmarkGroupTree(groups, mapper))
    assert.deepStrictEqual(ids, [...new Set(ids)])
  })

  test('drops a group the mapper drops, and its subtree with it', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B')
    ]
    const nodes = mapBookmarkGroupTree(groups, {
      mapGroup: (g, children) => g.id === 'A' ? null : { id: g.id, children }
    })
    assert.deepStrictEqual(flatIds(nodes), ['default'])
  })

  test('a missing group reference is skipped rather than throwing', () => {
    const groups = [group('default'), group('A', { bookmarkGroupIds: ['ghost'] })]
    assert.deepStrictEqual(flatIds(mapBookmarkGroupTree(groups, mapper)), ['default', 'A'])
  })

  test('accepts no arguments', () => {
    assert.deepStrictEqual(mapBookmarkGroupTree(), [])
  })
})

describe('getGroupBookmarkIds', () => {
  test('collects bookmarks from every nesting level', () => {
    const groups = [
      group('A', { bookmarkIds: ['a'], bookmarkGroupIds: ['B', 'D'] }),
      group('B', { bookmarkIds: ['b'], bookmarkGroupIds: ['C'] }),
      group('C', { bookmarkIds: ['c'] }),
      group('D', { bookmarkIds: ['d'] }),
      group('other', { bookmarkIds: ['x'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[0]), ['a', 'b', 'c', 'd'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1]), ['b', 'c'])
  })

  test('visits each group of a cycle once and skips missing groups', () => {
    const groups = [
      group('A', { bookmarkIds: ['a'], bookmarkGroupIds: ['B', 'ghost'] }),
      group('B', { bookmarkIds: ['b'], bookmarkGroupIds: ['A'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[0]), ['a', 'b'])
  })

  test('a back edge cannot open the selected group’s ancestor or its siblings', () => {
    const groups = [
      group('A', { bookmarkIds: ['a'], bookmarkGroupIds: ['B', 'D'] }),
      group('B', { bookmarkIds: ['b'], bookmarkGroupIds: ['C'] }),
      group('C', { bookmarkIds: ['c'], bookmarkGroupIds: ['A'] }),
      group('D', { bookmarkIds: ['d'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1]), ['b', 'c'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[2]), ['c'])
  })

  test('opens a shared bookmark once at its first position in the selected subtree', () => {
    const groups = [
      group('A', { bookmarkIds: ['x', 'a'], bookmarkGroupIds: ['B', 'D'] }),
      group('B', { bookmarkIds: ['b', 'b'], bookmarkGroupIds: ['C'] }),
      group('C', { bookmarkIds: ['x', 'c'] }),
      group('D', { bookmarkIds: ['c', 'd'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[0]), ['x', 'a', 'b', 'c', 'd'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1]), ['b', 'x', 'c'])
  })

  test('a shared child belongs to the first parent in tree order', () => {
    const groups = [
      group('A', { bookmarkGroupIds: ['X'] }),
      group('B', { bookmarkIds: ['b'], bookmarkGroupIds: ['X'] }),
      group('X', { bookmarkIds: ['x'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[0]), ['x'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1]), ['b'])
  })

  test('respects the sidebar default root when an import references it', () => {
    const groups = [
      group('default', { bookmarkIds: ['d'] }),
      group('A', { bookmarkIds: ['a'], bookmarkGroupIds: ['default'] })
    ]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1], ['default']), ['a'])
    assert.deepStrictEqual(getGroupBookmarkIds([...groups].reverse(), groups[1], ['default']), ['a'])
  })

  test('accepts a group without a bookmark list', () => {
    const groups = [{ id: 'A', bookmarkGroupIds: ['B'] }, group('B', { bookmarkIds: ['b'] })]
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[0]), ['b'])
  })
})

describe('sidebar group placement and Open all', () => {
  test('a missing group table has no rows, including during search', () => {
    for (const bookmarkGroups of [null, undefined]) {
      const result = buildVisibleTreeRows({
        bookmarkGroups,
        bookmarksMap: new Map(),
        getBookmarkTitle: item => item.title,
        keyword: 'server'
      })
      assert.deepEqual(result, { rows: [], matchedRowKeys: [] })
    }
  })

  // Two entrances into the same cycle. Collapsing A must not make Y the
  // parent of X and turn Z into a sibling of X.
  const groups = [
    group('A', { bookmarkGroupIds: ['X'] }),
    group('B', { bookmarkIds: ['b'], bookmarkGroupIds: ['Y'] }),
    group('X', { bookmarkIds: ['x'], bookmarkGroupIds: ['Y'] }),
    group('Y', { bookmarkIds: ['y'], bookmarkGroupIds: ['X', 'Z'] }),
    group('Z', { bookmarkIds: ['z'] })
  ]
  const visible = (expandedKeys, keyword) => buildVisibleTreeRows({
    bookmarkGroups: groups,
    defaultBookmarkGroupId: 'default',
    bookmarksMap: new Map(['x', 'y', 'z', 'b'].map(id => [id, { id, title: id }])),
    getBookmarkTitle: item => item.title,
    expandedKeys,
    keyword
  })

  test('collapsed branches keep their children even with a second parent', () => {
    const expanded = ['B', 'X', 'Y', 'Z']
    const collapsed = visible(expanded)
    assert.deepStrictEqual(collapsed.rows.map(r => r.item.id), ['A', 'B', 'b'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[1]), ['b'])

    const { rows } = visible(['A', ...expanded])
    assert.deepStrictEqual(rows.filter(r => r.isGroup).map(r => r.item.id), ['A', 'X', 'Y', 'Z', 'B'])
    assert.deepStrictEqual(rows.find(r => r.item.id === 'Z').path, ['A', 'X', 'Y'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[2]), ['x', 'y', 'z'])
    assert.deepStrictEqual(getGroupBookmarkIds(groups, groups[3]), ['y', 'z'])
  })

  test('search reveals only the owning path to a match', () => {
    const { rows, matchedRowKeys } = visible([], 'z')
    assert.deepStrictEqual(rows.map(r => r.item.id), ['A', 'X', 'Y', 'Z', 'z'])
    assert.deepStrictEqual(matchedRowKeys, ['bookmark:z'])
  })

  test('keyboard navigation and virtual rows distinguish numeric IDs from matching text', () => {
    const hosts = ['numeric.example', 'text.example']
    const ids = [42, '42']
    const { rows, matchedRowKeys } = buildVisibleTreeRows({
      bookmarkGroups: ids.map(id => group(id, { bookmarkIds: [id] })),
      bookmarksMap: new Map(ids.map((id, i) => [id, { id, host: hosts[i] }])),
      getBookmarkTitle: item => item.host,
      keyword: 'example'
    })
    const selected = key => rows.find(row => row.key === key).item
    assert.deepStrictEqual(matchedRowKeys.map(key => selected(key).host), hosts)
    assert.deepStrictEqual(ids.map(id => selected(getRowKey(id, true)).id), ids)
    assert.deepStrictEqual(matchedRowKeys, ids.map(id => getRowKey(id, false)))
    assert.equal(new Set(rows.map(row => row.key)).size, 4)
    assert.equal(getRowKey('42', true), 'group:42')
    assert.equal(getRowKey('42', false), 'bookmark:42')
  })

  test('only a parent with placed children or bookmarks has an expander', () => {
    const { rows } = buildVisibleTreeRows({
      bookmarkGroups: [
        group('A', { bookmarkGroupIds: ['X'] }),
        group('B', { bookmarkGroupIds: ['X'] }),
        group('X'),
        group('C', { bookmarkIds: ['c'] })
      ],
      defaultBookmarkGroupId: 'default'
    })
    assert.deepStrictEqual(rows.map(r => [r.item.id, r.hasChildren]), [
      ['A', true], ['B', false], ['C', true]
    ])
  })

  test('a deep collapsed import does not block the sidebar or Open all', () => {
    const chain = Array.from({ length: 10000 }, (_, i) => group('g' + i, {
      bookmarkGroupIds: i ? ['g' + (i - 1)] : [],
      bookmarkIds: i ? [] : ['deep']
    }))
    const other = group('other', { bookmarkIds: ['x'] })
    const bookmarkGroups = [other, ...chain]
    const { rows } = buildVisibleTreeRows({ bookmarkGroups, defaultBookmarkGroupId: 'default' })
    assert.deepStrictEqual(rows.map(r => r.item.id), ['other', 'g9999'])
    assert.deepStrictEqual(getGroupBookmarkIds(bookmarkGroups, other), ['x'])
    assert.deepStrictEqual(getGroupBookmarkIds(bookmarkGroups, chain.at(-1)), ['deep'])
  })
})

describe('findBookmarkGroupParent', () => {
  test('finds the parent by reference, with no level involved', () => {
    const groups = [
      group('default'),
      group('A', { bookmarkGroupIds: ['B'] }),
      group('B')
    ]
    assert.equal(findBookmarkGroupParent(groups, 'B').id, 'A')
  })

  test('returns undefined for a root', () => {
    const groups = [group('default'), group('A', { bookmarkGroupIds: ['B'] }), group('B')]
    assert.equal(findBookmarkGroupParent(groups, 'A'), undefined)
  })

  test('returns undefined when nothing references the id', () => {
    assert.equal(findBookmarkGroupParent([group('default')], 'nope'), undefined)
    assert.equal(findBookmarkGroupParent(), undefined)
  })
})
