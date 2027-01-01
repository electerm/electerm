const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = {}
const registry = import('../../client/components/common/ref.js')

test('component lookups follow remounts and the current window map', async () => {
  const {
    refs, getTerminalRef, getTerminalInfoRef, getSftpRef, getRemoteViewerRef, getTabBarRef
  } = await registry
  const terminal = {}
  const info = {}
  const sftp = {}
  const viewer = {}
  const bar = {}
  refs.add('term-one', terminal)
  refs.add('term-info-one', info)
  refs.add('sftp-one', sftp)
  refs.add('remote-viewer-one', viewer)
  refs.add('tab-bar-0', bar)
  assert.equal(getTerminalRef('one'), terminal)
  assert.equal(getTerminalInfoRef('one'), info)
  assert.equal(getSftpRef('one'), sftp)
  assert.equal(getRemoteViewerRef('one'), viewer)
  assert.equal(getTabBarRef(0), bar)

  const previous = window.refs
  const replacement = {}
  window.refs = new Map([['term-one', replacement]])
  assert.equal(getTerminalRef('one'), replacement)
  const seen = new Map()
  refs.forEach((value, key) => seen.set(key, value))
  assert.deepEqual(seen, window.refs)
  refs.remove('term-one')
  assert.equal(getTerminalRef('one'), undefined)
  assert.equal(previous.get('term-one'), terminal)
})

test('overlapping tab mounts retain the new instance until the last removal', async () => {
  const { refsTabs, getTabRef, sharedSshRequests, pendingTabMoves } = await registry
  const original = { id: 'one' }
  const restored = { ...original }
  const next = { tab: restored }
  sharedSshRequests.set(original, {})
  pendingTabMoves.set(original, {})
  refsTabs.add('tab-one', { tab: original })
  refsTabs.add('tab-one', next)
  refsTabs.remove('tab-one')
  assert.equal(getTabRef('one'), next)
  assert.equal(sharedSshRequests.has(restored), false)
  assert.equal(pendingTabMoves.has(restored), false)
  refsTabs.remove('tab-one')
  assert.equal(getTabRef('one'), undefined)
  assert.equal(refsTabs.addCounts.has('tab-one'), false)
})

test('file rows and batched transfers resolve in their own registries', async () => {
  const { refs, filesRef, getFileRef, refsTransfers, getTransferRef } = await registry
  const row = {}
  const batched = {}
  const standalone = {}
  refs.add('file-one', {})
  filesRef.add('file-one', row)
  assert.equal(getFileRef('one'), row)
  filesRef.remove('file-one')
  assert.equal(getFileRef('one'), undefined)

  refsTransfers.add('tr-b-one', batched)
  refsTransfers.add('tr--one', standalone)
  assert.equal(getTransferRef({ transferBatch: 'b', id: 'one' }), batched)
  assert.equal(getTransferRef({ id: 'one' }), standalone)
  refsTransfers.remove('tr-b-one')
  assert.equal(getTransferRef({ transferBatch: 'b', id: 'one' }), undefined)
  assert.deepEqual([...refsTransfers.entries()], [['tr--one', standalone]])
})
