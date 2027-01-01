const { test } = require('node:test')
const assert = require('node:assert/strict')
const loader = import('../../client/components/sftp/directory-loader.ts')
const directory = import('../../client/components/sftp/directory-state.ts')
const navigation = import('../../client/components/sftp/navigation.ts')

const buildTree = files => new Map(files.map(file => [file.id, file]))
const getFileList = (type, files) => files.filter(file => !file.name.startsWith('.'))
const a = { id: 'a', name: 'first' }
const b = { id: 'b', name: 'last' }

test('address navigation preserves literal names and pairs only valid child directories', async () => {
  const { addressPath, browseTarget } = await navigation
  const state = { localPath: '/local', remotePath: '/remote' }
  const literal = '/C:\\notes'
  assert.equal(addressPath('remote', literal, literal), literal)
  assert.equal(addressPath('remote', literal, '/'), '/C:/notes')
  assert.equal(addressPath('local', 'D:/', '/'), 'D:/')
  assert.equal(addressPath('local', '/folder///', '/'), '/folder')
  assert.deepEqual(browseTarget(state, 'remote', 'folder', true), {
    path: '/remote/folder', paired: { localPath: '/local/folder', source: 'remote' }
  })
  assert.deepEqual(browseTarget(state, 'remote', '..', true), { warning: '..' })
  assert.deepEqual(browseTarget(state, 'remote', undefined, false), { path: '/' })
})

test('refresh reads enough visible entries for the viewport and the current keyboard move', async () => {
  const { createListing } = await loader
  const state = { selectedFiles: new Set(['b']), remoteServerOrder: true }
  const move = { selection: state.selectedFiles }
  const listing = createListing(state, 1)
  listing.append([{ name: '.hidden' }], state)
  assert.equal(listing.needsMore(), true)
  listing.append([a], state, move, () => [b])
  assert.equal(listing.needsMore(), true)
  listing.append([b], state, move, () => assert.fail('re-read the same selection'))
  assert.equal(listing.needsMore(), false)
  const retry = createListing({ ...state, remote: [a] }, 0, {})
  retry.append([a], state, move, () => [b])
  assert.equal(retry.needsMore(), true)
  retry.append([{ name: 'other' }], { selectedFiles: new Set() }, move)
  assert.equal(retry.needsMore(), false)
})

test('a refresh restores the whole selection by name or defers to a newer selection', async () => {
  const { directoryUpdate, appendRemotePage, removedSelection } = await directory
  const state = { remotePath: '/', selectedType: 'remote', selectedFiles: new Set(['old-1', 'old-2']) }
  const { update, restore } = directoryUpdate(state, 'remote', '/', [a], { cursor: 'first' }, {
    getFileList, buildTree, getSelectedFiles: () => [a, b]
  })
  assert.deepEqual([...restore], ['last'])
  assert.equal(update.selectedFiles.size, 0)
  assert.equal(update.remoteRestore.selection, update.selectedFiles)
  const pending = { ...state, ...update }
  const page = {
    remotePath: '/', remoteCursor: 'first', added: [b], task: { item: b.name }, cursor: null
  }
  const append = next => appendRemotePage(next, page, buildTree, getFileList)
  assert.deepEqual([...append(pending).selectedFiles], ['a', 'b'])
  assert.equal(append(pending).lastClickedFile, b)
  const removed = removedSelection(pending, '/', new Set([b.name]))
  assert.deepEqual([...append({ ...pending, ...removed }).selectedFiles], ['a'])
  assert.equal(append({ ...pending, selectedFiles: new Set(['a']) }).selectedFiles, undefined)
  assert.equal(append({ ...pending, remoteCursor: 'new' }), null)
})

test('late link resolution only changes the original row and retains later pages', async () => {
  const { resolvedLinks } = await directory
  const state = {
    remote: [a, b], remotePath: '/', selectedType: 'remote', selectedFiles: new Set(['a', 'b']), lastClickedFile: a
  }
  const links = new Map([[a, null]])
  const removed = resolvedLinks(state, '/', links, buildTree)
  assert.deepEqual([...removed.selectedFiles], ['b'])
  assert.equal(removed.lastClickedFile, b)
  const fresh = { ...a }
  const late = resolvedLinks({ ...state, remote: [fresh, b] }, '/', links, buildTree)
  assert.equal(late.remote[0], fresh)
  assert.equal(late.remote[1], b)
  assert.equal(resolvedLinks(state, '/other', links, buildTree), null)
})
