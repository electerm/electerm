const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomInt } = require('node:crypto')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const FtpSrv = require('@electerm/ftp-srv')
const { Ftp } = require('../../app/server/session-ftp')

test('deleting a link to an FTP folder keeps the files of its target', {
  skip: process.platform === 'win32' && 'creating links needs a privilege on Windows',
  timeout: 20000
}, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'ftp-delete-link-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const page = join(root, 'public_html', 'index.html')
  await fs.mkdir(join(root, 'public_html'))
  await fs.writeFile(page, 'hello')
  await fs.symlink('public_html', join(root, 'www'))
  await fs.mkdir(join(root, 'old', 'empty'), { recursive: true })
  await fs.writeFile(join(root, 'old', 'file.txt'), 'old')
  await fs.symlink('../public_html', join(root, 'old', 'link'))

  // Like the default file system this lists a link as its target, but it
  // deletes the link itself. Only the ES module exports the class.
  const { FileSystem } = await import('@electerm/ftp-srv')
  class LinkFileSystem extends FileSystem {
    async delete (path) {
      const { fsPath } = this._resolvePath(path)
      const stat = await fs.lstat(fsPath)
      return stat.isDirectory() ? fs.rmdir(fsPath) : fs.unlink(fsPath)
    }
  }
  const firstPort = randomInt(20000, 48000)
  const server = new FtpSrv({
    url: 'ftp://127.0.0.1:0',
    endOnProcessSignal: false,
    pasv_min: firstPort,
    pasv_max: firstPort + 32,
    pasv_url: '127.0.0.1'
  })
  server.on('login', ({ connection }, resolve) => resolve({ fs: new LinkFileSystem(connection, { root }) }))
  await server.listen()
  t.after(() => server.close())
  const session = new Ftp({ host: '127.0.0.1', port: server.server.address().port, user: 'test', password: 'test' })
  const types = (await session.list('/')).map(({ name, type }) => name + ' ' + type)
  assert.deepEqual(types.sort(), ['old d', 'public_html d', 'www d'])

  await session.rmdir('/www')
  assert.deepEqual((await fs.readdir(root)).sort(), ['old', 'public_html'])
  assert.equal(await fs.readFile(page, 'utf8'), 'hello')

  // The same for a link inside of the deleted folder.
  await session.rmdir('/old')
  assert.deepEqual(await fs.readdir(root), ['public_html'])
  assert.equal(await fs.readFile(page, 'utf8'), 'hello')
})
