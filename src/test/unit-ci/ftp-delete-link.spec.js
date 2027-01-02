const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomInt } = require('node:crypto')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const FtpSrv = require('@electerm/ftp-srv')
const { FTPError, FileType } = require('basic-ftp')
const FtpClient = require('../../app/server/ftp-client')
const { Ftp } = require('../../app/server/session-ftp')

const reply = (code, text) => new FTPError({ code, message: `${code} ${text}` })

// Both /www and /old/www appear as directories even though they are links.
function linkedFolder (failure, rmdFailure) {
  const calls = []
  const session = new Ftp({})
  session.createOperationClient = async () => ({
    async list (path) {
      calls.push('LIST ' + path)
      if (path === '/') return ['www', 'old'].map(name => ({ name, type: FileType.Directory }))
      if (path === '/old') return [{ name: 'www', type: FileType.Directory }]
      return [{ name: 'index.html', type: FileType.File }]
    },
    async remove (path) {
      calls.push('DELE ' + path)
      if (path === '/old') throw reply(550, 'Is a directory.')
      if (failure && path.endsWith('/www')) throw failure
    },
    async removeEmptyDir (path) {
      calls.push('RMD ' + path)
      if (path === '/old' && !calls.includes('DELE /old/www')) throw reply(550, 'Directory not empty.')
      if (rmdFailure && path.endsWith('/www')) throw rmdFailure
    },
    async close () {}
  })
  return { session, calls }
}

test('an ambiguous DELE failure never authorizes traversal of a top-level or nested link', async () => {
  for (const failure of [
    reply(450, 'File busy.'),
    reply(550, 'Permission denied.'),
    reply(550, 'Delete operation failed.'),
    reply(550, '/other: Is a directory.'),
    reply(550, 'Not a directory.'),
    reply(550, 'Permission denied for directory not empty.'),
    reply(502, 'Command not implemented.'),
    new Error('Connection lost')
  ]) {
    for (const path of ['/www', '/old']) {
      const { session, calls } = linkedFolder(failure)
      await assert.rejects(session.rmdir(path), error => error === failure)
      const link = path === '/old' ? '/old/www' : '/www'
      assert.equal(calls.at(-1), 'DELE ' + link)
    }
  }
})

test('a directory-looking link must not be traversed if RMD cannot confirm a nonempty folder', async () => {
  for (const failure of [
    reply(550, 'Not a directory.'),
    reply(550, 'Permission denied.'),
    reply(550, '/other: Directory not empty.'),
    reply(450, 'Directory not empty.')
  ]) {
    const { session, calls } = linkedFolder(reply(550, 'Is a directory.'), failure)
    await assert.rejects(session.rmdir('/www'), error => error === failure)
    assert.deepEqual(calls, ['LIST /', 'DELE /www', 'RMD /www'])
  }
})

test('a server-side rmdir error naming a different path never authorizes traversal', async () => {
  for (const path of ['/www', '/old']) {
    const link = path === '/old' ? '/old/www' : '/www'
    const failure = reply(550, "ENOTEMPTY: directory not empty, rmdir '/srv/public_html'")
    for (const command of ['DELE', 'RMD']) {
      const dele = command === 'DELE' ? failure : reply(550, 'Is a directory.')
      const { session, calls } = linkedFolder(dele, failure)
      await assert.rejects(session.rmdir(path), error => error === failure)
      assert.equal(calls.at(-1), command + ' ' + link)
      assert.ok(!calls.includes('LIST ' + link))
    }
  }
})

test('explicit folder replies can echo the exact requested path at every depth', async () => {
  const session = new Ftp({})
  const removed = []
  const folders = new Map([['/', 'docs'], ['/docs', 'images']])
  session.createOperationClient = async () => ({
    async list (path) {
      if (folders.has(path)) return [{ name: folders.get(path), type: FileType.Directory }]
      return [{ name: 'logo', type: FileType.File }]
    },
    async remove (path) {
      if (!path.endsWith('/logo')) throw reply(550, path + ': Is a directory')
      removed.push(path)
    },
    async removeEmptyDir (path) {
      if (!removed.length) throw reply(550, path + ': Directory not empty')
      removed.push(path)
    },
    async close () {}
  })
  await session.rmdir('/docs')
  assert.deepEqual(removed, ['/docs/images/logo', '/docs/images', '/docs'])
})

test('a successful nonrecursive removal ends deletion without listing children', async () => {
  const { session, calls } = linkedFolder(reply(550, 'Is a directory.'))
  await session.rmdir('/www')
  assert.deepEqual(calls, ['LIST /', 'DELE /www', 'RMD /www'])
})

test('DELE and RMD compare echoed paths in the FTP control encoding', async () => {
  const session = new Ftp({})
  const client = new FtpClient()
  client.setEncoding('gbk')
  session.createOperationClient = async () => client
  const dir = client.encodeString('/文档')
  const removed = []
  client.client.list = async path => path === '/'
    ? [{ name: dir.slice(1), type: FileType.Directory }]
    : [{ name: 'file', type: FileType.File }]
  client.client.remove = async path => {
    if (path === dir) throw reply(550, path + ': Is a directory.')
    removed.push(path)
  }
  client.client.removeEmptyDir = async path => {
    if (!removed.length) throw reply(550, path + ': Directory not empty.')
    removed.push(path)
  }
  await session.rmdir('/文档')
  assert.deepEqual(removed, [dir + '/file', dir])
})

test('deleting a link to an FTP folder keeps the files of its target', {
  timeout: 20000
}, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'ftp-delete-link-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const page = join(root, 'public_html', 'index.html')
  await fs.mkdir(join(root, 'public_html'))
  await fs.writeFile(page, 'hello')
  // Windows junctions support directory links without symlink privileges.
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  await fs.symlink(join(root, 'public_html'), join(root, 'www'), linkType)
  await fs.mkdir(join(root, 'old', 'empty'), { recursive: true })
  await fs.writeFile(join(root, 'old', 'file.txt'), 'old')
  await fs.symlink(join(root, 'public_html'), join(root, 'old', 'link'), linkType)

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
