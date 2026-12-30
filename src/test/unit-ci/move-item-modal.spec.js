const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { autoRun, manage } = require('manate')

let code
before(async () => {
  const input = require.resolve('../../client/components/tree-list/move-item-modal.jsx')
  const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// Exercise the actual confirmation button with a selected destination,
// without mounting the surrounding UI or launching Electron.
function confirmMove (store, destination) {
  const module = {}
  const stubs = {
    manate: require('manate'),
    'manate/react': { auto: component => component },
    react: { useEffect () {}, useState: initial => [initial ?? destination] },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../bookmark-form/common/bookmark-group-tree-format': () => []
  }
  runInNewContext(code, {
    module,
    window: { store, translate: key => key },
    require: name => stubs[name] || {}
  })
  const modal = module.exports({ store })
  modal.props.footer.props.children[0].props.onClick()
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
