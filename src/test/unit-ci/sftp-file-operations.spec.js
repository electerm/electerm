const { test } = require('node:test')
const assert = require('node:assert/strict')
const { posix } = require('node:path')
const actions = import('../../client/components/sftp/file-actions.ts')
const editor = import('../../client/components/sftp/file-editor.ts')
const transfers = import('../../client/components/sftp/file-transfers.ts')

test('only a confirmed remote rename forgets the old name before refreshing', async t => {
  const { renameEntry } = await actions
  const calls = []
  const refresh = () => calls.push('refresh')
  const removed = entries => calls.push(entries)
  const client = { rename: async (...paths) => calls.push(paths) }
  global.window = { store: { onError: err => calls.push(err.message) } }
  t.after(() => { delete global.window })
  await renameEntry('remote', '/srv', client, 'name', 'D:/new', refresh, removed)
  assert.deepEqual(calls, [['/srv/name', '/D:/new'], [{ path: '/srv', name: 'name' }]])
  calls.length = 0
  client.rename = async () => { throw new Error('rename failed') }
  await renameEntry('remote', '/srv', client, 'name', 'new', refresh, removed)
  assert.deepEqual(calls, ['rename failed', 'refresh'])
})

test('local custom editors work without an active remote connection', async t => {
  const { openCustomEditor } = await editor
  global.window = { pre: { resolve: posix.resolve, runGlobalAsync: async (...args) => args } }
  t.after(() => { delete global.window })
  const file = { type: 'local', path: '/srv', name: 'file' }
  assert.deepEqual(await openCustomEditor(file, 'edit', null), ['openFileWithEditor', '/srv/file', 'edit'])
  assert.throws(() => openCustomEditor({ ...file, type: 'remote' }, 'edit', null), /Remote editor unavailable/)
})

test('manual editors open originals directly and wait for validated remote copies', async t => {
  const { openEditorFile } = await editor
  const calls = []
  const write = Promise.withResolvers()
  const open = (...args) => { calls.push(['open', ...args]) }
  const fail = () => calls.push('invalid')
  global.window = {
    pre: { tempDir: '/temp', resolve: posix.resolve, sep: '/' },
    fs: { writeFile: (...args) => { calls.push(['write', ...args]); return write.promise } }
  }
  t.after(() => { delete global.window })
  await openEditorFile({ type: 'local', path: '/srv', name: 'file' }, 'ignored', open, fail)
  assert.deepEqual(calls, [['open', '/srv/file']])
  const file = { type: 'remote', name: '../a.txt' }
  const editing = openEditorFile(file, 'text', open, fail)
  assert.equal(calls.length, 2)
  const path = calls[1][1]
  assert.equal(posix.dirname(path), '/temp')
  assert.deepEqual(calls[1], ['write', path, 'text'])
  write.resolve()
  await editing
  assert.deepEqual(calls[2], ['open', path, 'text'])
  window.pre.resolve = () => '/temp-other/file'
  await openEditorFile(file, 'text', open, fail)
  assert.deepEqual(calls.slice(3), ['invalid'])
})

test('a drop keeps the originating connection and rejects moves into the selection', async () => {
  const { planDrop, fileTransfer } = await transfers
  const source = { id: 'a', host: 'host' }
  const target = { id: 'b', host: 'host' }
  const tabs = [source, target]
  const file = { type: 'remote', tabId: 'a', host: 'host', id: '1', path: '/srv', name: 'item' }
  const folder = { ...file, name: 'folder', id: '2', isDirectory: true }
  assert.equal(planDrop([file, folder], folder, false, '/srv', source, tabs), undefined)
  assert.deepEqual(planDrop([file], folder, false, '/srv', target, tabs), {
    path: '/srv/folder', remoteToRemote: true
  })
  const drop = planDrop([file], { type: 'local' }, false, '/dest', target, tabs)
  const job = fileTransfer(file, { tabId: drop.tab.id }, target.id, 'local', drop.path, drop.operation)
  assert.equal(job.tabId, 'a')
  assert.equal(job.localTabId, 'b')
  assert.equal(job.toPath, '/dest/item')
})
