const { test } = require('node:test')
const assert = require('node:assert/strict')
const { generateKeyPairSync, randomInt } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { promisify } = require('node:util')
const FtpSrv = require('@electerm/ftp-srv')
const { Client, Server, utils } = require('@electerm/ssh2')
const { fsExport } = require('../../app/lib/fs')
const { Ftp } = require('../../app/server/session-ftp')
const { Sftp } = require('../../app/server/session-sftp')

const { STATUS_CODE, flagsToString } = utils.sftp

function serveFiles (sftp, root) {
  const files = new Map()
  sftp.on('OPEN', (id, path, flags) => {
    try {
      const fd = fs.openSync(join(root, path), flagsToString(flags))
      files.set(String(fd), fd)
      sftp.handle(id, Buffer.from(String(fd)))
    } catch {
      sftp.status(id, STATUS_CODE.FAILURE)
    }
  })
  sftp.on('LSTAT', (id, path) => {
    const stat = fs.lstatSync(join(root, path), { throwIfNoEntry: false })
    if (stat) sftp.attrs(id, stat)
    else sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
  })
  sftp.on('CLOSE', (id, handle) => {
    fs.closeSync(files.get(handle.toString()))
    sftp.status(id, STATUS_CODE.OK)
  })
}

const panels = {
  async local (t, root) {
    return path => fsExport.touch(join(root, path))
  },
  async sftp (t, root) {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
    })
    const server = new Server({ hostKeys: [privateKey] }, client => {
      client.on('error', () => {})
      client.on('authentication', auth => auth.accept())
      client.on('session', accept => {
        accept().on('sftp', accept => serveFiles(accept(), root))
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const client = new Client()
    t.after(() => {
      client.end()
      server.close()
    })
    client.connect({ host: '127.0.0.1', port: server.address().port, username: 'user', password: 'test' })
    await once(client, 'ready')
    const session = new Sftp({}, null, true)
    session.sftp = await promisify(client.sftp.bind(client))()
    return path => session.touch(path)
  },
  async ftp (t, root) {
    const port = randomInt(20000, 50000)
    const server = new FtpSrv({ url: `ftp://127.0.0.1:${port}`, pasv_url: '127.0.0.1', pasv_min: port + 1, pasv_max: port + 100, anonymous: true })
    server.on('login', (data, resolve) => resolve({ root }))
    await server.listen()
    t.after(() => server.close())
    const session = new Ftp({ host: '127.0.0.1', port, user: 'anonymous', password: 'test' })
    return path => session.touch(path)
  }
}

for (const [type, connect] of Object.entries(panels)) {
  test(`${type}: a new file does not empty an existing file with the same name`, async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'electerm-new-file-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const touch = await connect(t, root)
    fs.mkdirSync(join(root, 'sub'))
    for (const name of ['notes.txt', '.env', 'sub/план 1.md']) {
      fs.writeFileSync(join(root, name), 'keep me')
      await assert.rejects(touch('/' + name), /file already exists/i)
      assert.equal(fs.readFileSync(join(root, name), 'utf8'), 'keep me')
    }
    await touch('/sub/notes.txt')
    assert.equal(fs.readFileSync(join(root, 'sub/notes.txt'), 'utf8'), '')
  })
}
