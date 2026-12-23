const { test } = require('node:test')
const assert = require('node:assert/strict')
const paths = import('../../client/common/resolve.js')
const rows = import('../../client/components/sftp/file-read.js')

function localSeparator (t, sep) {
  global.window = { pre: { sep } }
  t.after(() => { delete global.window })
}

test('local Unix listing rows keep the root and literal filename when opened again', async t => {
  localSeparator(t, '/')
  const { fileEntryPath } = await paths
  const { getLocalFileInfoFromStat } = await rows
  for (const path of ['/', '/srv']) {
    for (const name of ['a\\b', '\\\\notes', 'C:report', 'C:\\notes']) {
      const full = path === '/' ? '/' + name : path + '/' + name
      const listed = fileEntryPath({ type: 'local', path, name })
      assert.equal(listed, full)
      const row = getLocalFileInfoFromStat(listed, {})
      assert.equal(row.path, path)
      assert.equal(row.name, name)
      assert.equal(fileEntryPath(row), full)
    }
  }
})

test('the parent row round-trips a top-level name with backslashes', async t => {
  localSeparator(t, '/')
  const { fileEntryPath, parentDirectory } = await paths
  const { getFolderFromFilePath } = await rows
  for (const type of ['remote', 'local']) {
    for (const parent of ['/a\\b', '/\\\\notes', '/C:docs\\work']) {
      const target = parentDirectory(parent + '/child', type)
      const row = getFolderFromFilePath(target, type === 'remote')
      assert.equal(fileEntryPath({ type, ...row }), parent)
      assert.equal(parentDirectory(parent, type), '/')
    }
    assert.equal(parentDirectory('/', type), '/')
    assert.equal(parentDirectory(undefined, type), '/')
  }
})

test('Windows drive and WSL navigation apply only to the local pane', async t => {
  localSeparator(t, '\\')
  const { fileEntryPath, parentDirectory } = await paths
  const { getFolderFromFilePath } = await rows
  const distro = '\\\\wsl.localhost\\Ubuntu'
  for (const name of ['C:', distro]) {
    assert.equal(fileEntryPath({ type: 'local', path: '/', name }), name)
    assert.equal(fileEntryPath({ type: 'local', path: name, name: 'etc' }), name + '\\etc')
    assert.equal(fileEntryPath({ type: 'remote', path: '/srv/', name }), '/srv/' + name)
  }
  assert.equal(parentDirectory(distro, 'local'), '/')
  assert.equal(parentDirectory('C:\\Users', 'local'), 'C:')
  assert.equal(fileEntryPath({ type: 'remote', path: '/C:/Users', name: 'me' }), '/C:/Users/me')
  const row = getFolderFromFilePath('/a\\b', true)
  assert.equal(fileEntryPath({ type: 'remote', ...row }), '/a\\b')
})
