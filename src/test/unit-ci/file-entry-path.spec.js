const { test } = require('node:test')
const assert = require('node:assert/strict')
const paths = import('../../client/common/resolve.ts')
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

test('create and rename accept absolute destinations and preserve literal basenames', async t => {
  localSeparator(t, '/')
  const { fileInputPath } = await paths
  for (const type of ['local', 'remote']) {
    assert.equal(fileInputPath(type, '/srv', '/tmp/out'), '/tmp/out')
    assert.equal(fileInputPath(type, '/srv', '/C:/Users/me'), '/C:/Users/me')
    assert.equal(fileInputPath(type, '/srv', 'C:\\notes'), '/srv/C:\\notes')
    assert.equal(fileInputPath(type, '/srv', '\\\\notes'), '/srv/\\\\notes')
  }
  assert.equal(fileInputPath('remote', '/C:/Users', 'D:/out.txt'), '/D:/out.txt')
  assert.equal(fileInputPath('remote', '/C:/Users', 'D:report'), '/C:/Users/D:report')
  window.pre.sep = '\\'
  assert.equal(fileInputPath('local', 'C:\\srv', 'D:\\out'), 'D:\\out')
})

test('only complete SFTP drive components select a Windows terminal path', async () => {
  const { sftpPathForTerminal } = await import('../../client/common/normalize-remote-path.ts')
  const { createCdCommand } = await import('../../client/components/terminal/ssh-reload-state.js')
  for (const path of ['/C:docs', '/C:\\notes', '/srv/\\\\notes']) {
    assert.equal(createCdCommand(sftpPathForTerminal(path), { remote: true }), "cd '" + path + "'")
  }
  assert.equal(sftpPathForTerminal('/C:'), 'C:\\')
  assert.equal(sftpPathForTerminal('/D:/Users/me'), 'D:\\Users\\me')
})

test('terminal sync keeps absolute Unix paths and converts bare Windows drives', async () => {
  const { normalizeRemoteCwd, default: normalizeRemotePath, sftpPathForTerminal } = await import('../../client/common/normalize-remote-path.ts')
  for (const missing of [undefined, null, '']) {
    assert.equal(normalizeRemotePath(missing), missing)
    assert.equal(normalizeRemoteCwd(missing), missing)
  }
  for (const path of ['/C:\\notes', '/a\\b', '/C:docs', '/C:/Users', '/D:', '/']) {
    assert.equal(normalizeRemoteCwd(sftpPathForTerminal(path)), path)
  }
  assert.equal(normalizeRemoteCwd('/C:\\notes/'), '/C:\\notes')
  assert.equal(normalizeRemoteCwd('D:\\Users\\me'), '/D:/Users/me')
  assert.equal(normalizeRemotePath('/C:\\notes'), '/C:/notes')
})
