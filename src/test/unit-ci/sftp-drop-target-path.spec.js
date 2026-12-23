const { test } = require('node:test')
const assert = require('node:assert/strict')
const target = import('../../client/components/sftp/drop-target-path.js')
const join = import('../../client/common/safe-join.js')

test('drops on files or empty space keep the open Windows drive root (#4397)', async () => {
  const { getDropTargetPath } = await target
  const { default: safeJoin } = await join
  for (const current of ['d:', 'd:\\', 'd:/']) {
    const row = { path: '/', name: 'd:', isDirectory: false }
    const base = getDropTargetPath(row, current, true)
    assert.equal(safeJoin(base, '.viminfo'), 'd:\\.viminfo')
    assert.equal(safeJoin(base, 'a:b.txt'), 'd:\\a_b.txt')
  }
})

test('a drive can be targeted from the drive list or the parent row', async () => {
  const { getDropTargetPath } = await target
  const row = { path: '', name: 'D:', isDirectory: true }
  assert.equal(getDropTargetPath(row, '/', true), 'D:\\')
  assert.equal(getDropTargetPath({ ...row, isParent: true }, 'D:\\sub', true), 'D:\\')
  assert.equal(getDropTargetPath({ ...row, path: 'D:', name: 'sub' }, 'D:', true), 'D:\\sub')
})

test('the Windows drive picker cannot receive files without a selected drive', async () => {
  const { getDropTargetPath } = await target
  const row = { path: '', name: '/', isDirectory: false }
  assert.equal(getDropTargetPath(row, '/', true), null)
  assert.equal(getDropTargetPath({ ...row, isParent: true, isDirectory: true }, 'D:\\', true), null)
  assert.equal(getDropTargetPath(row, '/', false), '/')
})

test('folder names that resemble drives stay inside remote and WSL directories', async () => {
  const { getDropTargetPath } = await target
  const row = { path: '/', name: 'D:', isDirectory: true }
  // An existing remote folder is addressed literally. The drive picker is local.
  assert.equal(getDropTargetPath(row, '/', false), '/D:')
  assert.equal(getDropTargetPath(row, '/srv', false), '/srv/D:')
  assert.equal(getDropTargetPath({ ...row, name: '' }, '/', false), '/')
  const path = '\\\\wsl.localhost\\Ubuntu\\home'
  assert.equal(getDropTargetPath({ ...row, path: '' }, path, true), path + '\\D_')
})

test('a parent at the filesystem root is distinct from the blank drop row', async () => {
  const { getDropTargetPath } = await target
  const row = { path: '', name: '', isDirectory: true }
  assert.equal(getDropTargetPath(row, '/work', false), '/work')
  const parent = { ...row, isParent: true }
  assert.equal(getDropTargetPath(parent, '/work', false), '/')
  assert.equal(getDropTargetPath(parent, 'D:\\', true), null)
})

test('drops address an existing folder and parent literally, including backslashes', async () => {
  const { getDropTargetPath } = await target
  for (const name of ['a\\b', 'C:\\notes', '\\\\dir', 'report:2024']) {
    const row = { path: '/', name, isDirectory: true }
    const folder = '/' + name
    assert.equal(getDropTargetPath(row, '/', false), folder)
    assert.equal(getDropTargetPath({ ...row, isParent: true }, folder + '/child', false), folder)
    assert.equal(getDropTargetPath({ ...row, name: 'sub' }, folder, false), folder + '/sub')
  }
  for (const name of ['..', '.', '/tmp', '../other', 'a/b', '..\\other', 'a\0b']) {
    assert.equal(getDropTargetPath({ name, isDirectory: true }, '/srv', false), null)
  }
})

test('a WSL distribution root can receive drops from the picker or the parent row', async () => {
  const { getDropTargetPath } = await target
  for (const name of ['\\\\wsl.localhost\\Ubuntu', '\\\\wsl$\\Debian']) {
    const row = { path: '/', name, isDirectory: true }
    assert.equal(getDropTargetPath(row, '/', true), name)
    assert.equal(getDropTargetPath({ ...row, isParent: true }, name + '\\home', true), name)
    assert.equal(getDropTargetPath(row, '/', false), '/' + name)
  }
})
