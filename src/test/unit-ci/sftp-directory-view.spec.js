const { test } = require('node:test')
const assert = require('node:assert/strict')
const directory = import('../../client/components/sftp/directory-view.js')
const locations = import('../../client/components/sftp/location-history.js')

test('each pane reuses its filtered and sorted view without reading entries again', async () => {
  const { createDirectoryView } = await directory
  let reads = 0
  const files = Array.from({ length: 1000 }, (_, i) => ({
    id: i + 1,
    get name () { reads++; return 'file-' + i }
  }))
  const local = createDirectoryView()
  const remote = createDirectoryView()
  const view = local(files, false, 'FILE-9', 'id', 'desc')
  assert.equal(view.length, 111)
  assert.equal(view[0].id, 1000)
  remote(files, true, '', 'id', 'asc')
  const before = reads
  assert.equal(local(files, false, 'FILE-9', 'id', 'desc'), view)
  assert.equal(reads, before)
  assert.notEqual(local([...files], false, 'FILE-9', 'id', 'desc'), view)
  assert.equal(local(files, true, 'missing', 'id', 'asc').length, 0)
})

test('drafts and directories stay first in both directions and FTP fallback times are sortable', async () => {
  const { createDirectoryView } = await directory
  const view = createDirectoryView()
  const files = [
    { id: 1, name: 'z', modifyTimeSortKey: 15, isDirectory: false },
    { id: 2, name: '.a', modifyTime: 10, isDirectory: false },
    { id: 3, name: 'b', modifyTime: 30, isDirectory: true },
    { name: '', isDirectory: false, isEditing: true }
  ]
  const names = (...args) => view(files, ...args).map(f => f.name)
  assert.deepEqual(names(true, '', 'modifyTime', 'asc'), ['', 'b', '.a', 'z'])
  assert.deepEqual(names(true, '', 'modifyTime', 'desc'), ['', 'b', 'z', '.a'])
  assert.deepEqual(names(false, '', 'name', 'asc'), ['', 'b', 'z'])
  assert.deepEqual(names(false, 'z', 'name', 'asc'), ['', 'z'])
  assert.deepEqual(files.map(f => f.name), ['z', '.a', 'b', ''])
})

test('arrow and shift selection wrap, extend and shrink from the visible selection edges', async () => {
  const { adjacentFile, rangeSelection } = await directory
  const files = Array.from('abcde', id => ({ id }))
  const at = id => files.find(f => f.id === id)
  const ids = new Set('bcd')
  assert.equal(adjacentFile(files, ids, 1).id, 'e')
  assert.equal(adjacentFile(files, ids, -1).id, 'a')
  assert.equal(adjacentFile(files, new Set('a'), -1).id, 'e')
  assert.equal(adjacentFile(files, new Set('e'), 1).id, 'a')
  assert.equal(adjacentFile(files, new Set('x'), -1).id, 'a')
  assert.equal(adjacentFile([], ids, 1), undefined)
  assert.deepEqual([...rangeSelection(files, ids, at('c'), at('b'))], ['c', 'd'])
  assert.deepEqual([...rangeSelection(files, ids, at('c'), at('d'))], ['b', 'c'])
  assert.deepEqual([...rangeSelection(files, ids, at('a'), at('d'))], ['a', 'b', 'c', 'd'])
})

test('local and remote history keys separate protocols, bookmarks, users and ports', async () => {
  const { historyKey } = await locations
  const tab = { type: 'ssh', host: 'example', username: 'user', password: 'secret' }
  const key = historyKey('remote', tab, 'alice')
  assert.ok(!key.includes('secret'))
  assert.equal(key, historyKey('remote', { ...tab, port: '22', id: 'another-session' }, 'alice'))
  for (const change of [{ port: 23 }, { host: 'other' }, { type: 'ftp' }, { srcId: 'bookmark' }]) {
    assert.notEqual(key, historyKey('remote', { ...tab, ...change }, 'alice'))
  }
  assert.notEqual(key, historyKey('remote', tab, 'bob'))
  assert.equal(historyKey('remote', tab), undefined)
  assert.notEqual(key, historyKey('local', tab))
  assert.equal(historyKey('local', tab), historyKey('local', {}))
})

test('open panes share bounded history, tolerate bad data and keep unidentified sessions private', async t => {
  const { createLocationHistory } = await locations
  const data = new Map()
  const originalWindow = global.window
  t.after(() => { global.window = originalWindow })
  global.window = {
    et: { isWebApp: true },
    localStorage: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  }
  const first = createLocationHistory('key', 2)
  const other = createLocationHistory('key', 2)
  first.remember('/one', 'file')
  other.remember('/two', 'second')
  first.remember('/one', 'changed')
  assert.deepEqual(other.read(), [{ path: '/one', item: 'changed' }, { path: '/two', item: 'second' }])
  other.remember('/three')
  assert.deepEqual(first.read().map(entry => entry.path), ['/three', '/one'])
  data.set('key', '[null,3,{},{"path":"/good"},{"path":"bad","item":42}]')
  assert.deepEqual(first.read(), [{ path: '/good' }])
  createLocationHistory(undefined, 2).remember('/private', 'name')
  assert.deepEqual(createLocationHistory(undefined, 2).read(), [])
  assert.equal(data.size, 1)
  delete global.window.localStorage
  first.remember('/next', 'item')
  assert.deepEqual(first.read().map(entry => entry.path), ['/next', '/good'])
})
