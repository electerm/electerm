process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { PassThrough } = require('node:stream')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function loadTransfer (t) {
  // Electron provides original-fs. Use Node's fs for the local endpoint here.
  const load = Module._load
  const stub = t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'original-fs') return require('node:fs')
    return load.call(this, name, ...args)
  })
  const { Transfer } = require('../../app/server/transfer')
  stub.mock.restore()
  return Transfer
}

// Opens a session channel per exec, like ssh2, then lets respond() reply.
function makeConn (respond) {
  const conn = {
    commands: [],
    channels: [],
    _chanMgr: { add (onOpen) { conn.lastOpen = onOpen; return 1 } },
    exec (cmd, cb) {
      conn.commands.push(cmd)
      const channel = new PassThrough()
      channel.stderr = new PassThrough()
      conn.channels.push(channel)
      this._chanMgr.add(() => {})
      conn.lastOpen(undefined, channel)
      setImmediate(() => respond(cmd, channel, cb))
    }
  }
  return conn
}

function download (Transfer, conn, localPath) {
  return new Promise(resolve => {
    // eslint-disable-next-line no-new
    new Transfer({
      id: 't1',
      remotePath: '/r',
      localPath,
      isDirectory: true,
      conn,
      sftp: {},
      ws: { s: msg => msg.id.startsWith('transfer:data:') || resolve(msg), close () {} }
    })
  })
}

function tempDir (t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-folder-'))
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}

test('a folder transfer closes the channels a refused exec left open', async t => {
  const Transfer = loadTransfer(t)
  const conn = makeConn((cmd, channel, cb) => cb(new Error('Unable to exec')))

  const msg = await download(Transfer, conn, path.join(tempDir(t), 'r'))
  assert.equal(msg.id, 'transfer:err:t1')
  assert.equal(msg.error.message, 'Unable to exec')
  assert.equal(conn.channels.length, 2)
  assert.ok(conn.channels.every(c => c.destroyed))
})

test('a folder download from a server that allows exec still uses tar', async t => {
  const Transfer = loadTransfer(t)
  const tar = require('tar')
  const root = tempDir(t)
  const source = path.join(root, 'source')
  fs.mkdirSync(path.join(source, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(source, 'sub', 'a.txt'), 'hello')
  const conn = makeConn((cmd, channel, cb) => {
    cb(undefined, channel)
    if (cmd.startsWith('tar ')) return tar.c({ cwd: source }, ['.']).pipe(channel)
    channel.end(cmd === 'uname -s' ? 'Linux\n' : '5\n')
  })

  const msg = await download(Transfer, conn, path.join(root, 'r'))
  assert.equal(msg.id, 'transfer:end:t1')
  assert.equal(fs.readFileSync(path.join(root, 'r', 'sub', 'a.txt'), 'utf8'), 'hello')
  assert.equal(conn.commands.length, 3)
})
