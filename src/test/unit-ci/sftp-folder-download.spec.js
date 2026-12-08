const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { downloadSftpFolder } = require('../../app/server/sftp-folder-download')

async function fixture (t) {
  const base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sftp-tree-'))
  t.after(() => fs.promises.rm(base, { force: true, recursive: true }))
  const destination = path.join(base, 'out')
  const tree = new Map()
  const contents = new Map()
  const attrs = { mode: 0o040755, isDirectory: () => true }
  const sftp = {
    lstat (p, cb) { cb(null, attrs) },
    readdir (p, cb) { cb(null, tree.get(p)) },
    createReadStream (p) { return Readable.from([contents.get(p)]) }
  }
  function file (name, content, parent = '/root') {
    const data = Buffer.from(content)
    contents.set(parent + '/' + name, data)
    return { filename: name, attrs: { mode: 0o100644, size: data.length } }
  }
  const dir = filename => ({ filename, attrs })
  return { base, destination, sftp, file, dir, tree, download: opts => downloadSftpFolder(sftp, '/root', destination, opts) }
}

test('merges a tree, preserves unrelated files and reports copied bytes once', async t => {
  const { destination, file, dir, tree, download } = await fixture(t)
  tree.set('/root', [dir('sub'), file('old.txt', 'new')])
  tree.set('/root/sub', [file('nested', 'value', '/root/sub'), dir('empty')])
  tree.set('/root/sub/empty', [])
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'old.txt'), 'original')
  await fs.promises.writeFile(path.join(destination, 'untouched'), 'keep')
  const progress = []
  assert.equal(await download({ onProgress: (bytes, total) => progress.push([bytes, total]) }), 8)
  assert.deepEqual(progress.at(-1), [8, 8])
  assert.deepEqual(await fs.promises.readdir(path.join(destination, 'sub/empty')), [])
  for (const [name, data] of [['old.txt', 'new'], ['untouched', 'keep'], ['sub/nested', 'value']]) {
    assert.equal(await fs.promises.readFile(path.join(destination, name), 'utf8'), data)
  }
})

test('rejects names mapped to the same destination before copying either file', async t => {
  const { tree, file, destination, download } = await fixture(t)
  tree.set('/root', [file('a:b', 'first'), file('a_b', 'second')])
  await assert.rejects(download(), /Duplicate destination/)
  assert.equal(fs.existsSync(path.join(destination, 'a_b')), false)
})

test('propagates a failed mkdir even for an empty tree', async t => {
  const { tree, destination, download } = await fixture(t)
  tree.set('/root', [])
  await fs.promises.writeFile(destination, 'file')
  await assert.rejects(download(), /not a directory/)
})

test('does not traverse an existing local directory link', async t => {
  const { tree, base, destination, download, dir } = await fixture(t)
  const other = path.join(base, 'other')
  await fs.promises.mkdir(other)
  await fs.promises.mkdir(destination)
  await fs.promises.symlink(other, path.join(destination, 'sub'), 'junction')
  tree.set('/root', [dir('sub')])
  tree.set('/root/sub', [dir('empty')])
  tree.set('/root/sub/empty', [])
  await assert.rejects(download(), /not a directory/)
  assert.deepEqual(await fs.promises.readdir(other), [])
})

test('reports a symbolic link from the remote listing before copying it', async t => {
  const { tree, download } = await fixture(t)
  tree.set('/root', [{ filename: 'link', attrs: { mode: 0o120777 } }])
  await assert.rejects(download(), /Unsupported SFTP file type.*link/)
})

test('aborting a file leaves its previous contents and removes staging files', async t => {
  const { tree, destination, download, file } = await fixture(t)
  tree.set('/root', [file('keep', 'new')])
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'keep'), 'old')
  const controller = new AbortController()
  await assert.rejects(download({
    signal: controller.signal,
    onProgress () { controller.abort() }
  }), { name: 'AbortError' })
  assert.deepEqual(await fs.promises.readdir(destination), ['keep'])
  assert.equal(await fs.promises.readFile(path.join(destination, 'keep'), 'utf8'), 'old')
})
