const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function fixture () {
  const pendingTabMoves = new WeakMap()
  let saved
  const Session = await load('../components/session/session.tsx', { translate: key => key }, {
    react: require('react'),
    '@electerm/manate/react/class-components': require('react'),
    '../common/ref': { pendingTabMoves },
    '../sftp/list-table-ui': { minSftpHeight: 240 },
    '../../common/constants': { paneMap: { terminal: 'terminal', fileManager: 'fileManager' } },
    '../../common/safe-local-storage': {
      getItemJSON: () => saved,
      setItemJSON: (key, value) => { saved = value }
    }
  })
  function open (tab, layout) {
    saved = layout
    const pane = new Session({ tab, config: {}, width: 1200, height: 820, computeHeight: h => h - 20 })
    pane.setState = update => Object.assign(pane.state, update(pane.state))
    return pane
  }
  return { open, pendingTabMoves, read: () => saved }
}

test('session splits keep valid bounds and reject malformed storage fields', async () => {
  const { open } = await fixture()
  for (const size of [20, 37.5, 80]) {
    const split = { position: 'right', size, hideLocal: true }
    const pane = open({ sshSftpSplitView: true }, split)
    assert.deepEqual({ ...pane.state.split }, split)
    assert.equal(pane.isSplitReversed(), true)
    assert.equal(pane.paneSize(size).width, 12 * size)
  }
  for (const invalid of [null, false, 'left', { position: 'wrong', hideLocal: 1, size: '30' }, { size: 81 }]) {
    assert.deepEqual({ ...open({}, invalid).state.split }, { position: 'auto', hideLocal: false, size: 50 })
  }
})

test('resizing an older split preserves newer saved choices across tabs', async () => {
  const { open, read } = await fixture()
  const older = open({}, { position: 'left' })
  open({}, { position: 'bottom', hideLocal: true, size: 44 })
  older.updateSplit({ size: 28 }, false)
  assert.equal(read().size, 44)
  older.updateSplit({ size: 35 })
  assert.deepEqual({ ...read() }, { position: 'bottom', hideLocal: true, size: 35 })
  assert.equal(older.state.split.position, 'left')
})

test('only terminal moves bring pane preferences into the new window', async () => {
  const { open, pendingTabMoves } = await fixture()
  const tab = { id: 'moved' }
  const split = { position: 'top', size: 36, hideLocal: true }
  pendingTabMoves.set(tab, { snapshot: { preferences: { split, wrapDisabled: true } } })
  const terminal = open(tab)
  assert.equal(terminal.state.split, split)
  assert.equal(terminal.state.wrapDisabled, true)
  assert.equal(terminal.state.broadcastInput, false)
  pendingTabMoves.set(tab, { snapshot: { files: {}, remoteFiles: [] } })
  assert.equal(open(tab).state.split.position, 'auto')
})
