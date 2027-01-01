const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { autoRun, manage } = require('@electerm/manate')

let code
before(async () => {
  const input = require.resolve('../../client/components/tree-list/move-item-modal.tsx')
  const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// Exercise the actual confirmation button with a selected destination,
// without mounting the surrounding UI or launching Electron.
function confirmMove (store, destination, search = '', nodes = []) {
  const module = {}
  const stubs = {
    '@electerm/manate': require('@electerm/manate'),
    '@electerm/manate/react': { auto: component => component },
    react: { useEffect () {}, useState: initial => [initial === undefined ? destination : search] },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../bookmark-form/common/bookmark-group-tree-format': () => nodes
  }
  runInNewContext(code, {
    module,
    window: { store, translate: key => key },
    require: name => stubs[name] || {}
  })
  const modal = module.exports({ store })
  const tree = modal.props.children[1].props.children.props
  modal.props.footer.props.children[0].props.onClick()
  return tree
}

for (const isGroup of [false, true]) {
  const key = isGroup ? 'bookmarkGroupIds' : 'bookmarkIds'
  test('Move To publishes both changes to ' + key + ' in one save', t => {
    const source = { id: 'x', [key]: ['a'] }
    const target = { id: 'y', [key]: [], level: 2 }
    const item = { id: 'a', level: 2 }
    const store = manage({
      openMoveModal: true,
      moveItem: item,
      moveItemIsGroup: isGroup,
      bookmarkGroups: isGroup ? [source, target, item] : [source, target],
      storeAssign (patch) { Object.assign(this, patch) }
    })
    const snapshots = []
    const watch = autoRun(() => snapshots.push(JSON.parse(JSON.stringify(store.bookmarkGroups))))
    watch.start()
    t.after(() => watch.stop())
    confirmMove(store, 'y')
    // A deleted destination can only be detected if the save that removes
    // the original membership also identifies the requested destination.
    const moved = [{ id: 'x', [key]: [] }, { id: 'y', [key]: ['a'], level: 2 }]
    if (isGroup) moved.push({ id: 'a', level: 3 })
    assert.deepEqual(snapshots.slice(1), [moved])
  })
}

test('Move To finds and saves to an imported folder with ID __root__', () => {
  const parent = { id: 'source', bookmarkIds: [1] }
  const target = { id: '__root__', bookmarkIds: [] }
  const store = {
    openMoveModal: true,
    moveItem: { id: 1 },
    moveItemIsGroup: false,
    bookmarkGroups: [parent, target],
    storeAssign (patch) { Object.assign(this, patch) }
  }
  const nodes = [{
    key: target.id,
    value: target.id,
    title: 'Production',
    children: [{ key: 'child', value: 'child', title: 'West' }]
  }]
  const tree = confirmMove(store, target.id, 'production', nodes)
  assert.deepEqual([...tree.expandedKeys], [target.id, 'child'])
  assert.deepEqual([...target.bookmarkIds], [1])
  assert.equal(parent.bookmarkIds.length, 0)
})

test('Move To can still search for the root and move a group out of a folder', () => {
  const parent = { id: 'source', bookmarkGroupIds: [1] }
  const item = { id: 1, level: 2 }
  const store = {
    openMoveModal: true,
    moveItem: item,
    moveItemIsGroup: true,
    bookmarkGroups: [parent, item],
    storeAssign (patch) { Object.assign(this, patch) }
  }
  const tree = confirmMove(store, '', 'root')
  assert.deepEqual([...tree.expandedKeys], [''])
  assert.equal(parent.bookmarkGroupIds.length, 0)
  assert.equal(item.level, undefined)
})
