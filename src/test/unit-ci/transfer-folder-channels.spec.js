process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const { EventEmitter } = require('node:events')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { PassThrough, Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const tar = require('tar')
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

test('a shared transfer respects the handle limit during directory replacement', async t => {
  const Transfer = loadTransfer(t)
  const { Sftp } = require('../../app/server/session-sftp')
  const session = new Sftp({}, null, true)
  const handles = new Set()
  const open = (path, cb) => {
    if (handles.size === 2) return cb(new Error('Too many handles'))
    handles.add(path)
    cb(null, path)
  }
  session.sftp = {
    maxOpenHandles: 2,
    opendir: open,
    readdir (handle, cb) { cb(null, Array.from({ length: 160 }, (_, i) => ({ filename: String(i) }))) },
    open (path, mode, cb) { open(path, cb) },
    fstat () {}, // Hold the download open while navigating.
    close (handle, cb) { handles.delete(handle); cb() }
  }
  const first = await session.listPage('/current')
  await session.acceptDirectory(first.cursor)
  const transfer = new Transfer({
    remotePath: '/current/file',
    conn: { sftp (cb) { cb(new Error('No spare channel')) } },
    sftp: session.sftp,
    fileSession: session
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(handles.size, 2)
  const next = session.listPage('/next')
  transfer.destroy()
  transfer.kill()
  await session.acceptDirectory((await next).cursor)
  assert.deepEqual([...handles], ['/next'])
  session.kill()
  assert.equal(handles.size, 0)
})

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

function folderTransfer (Transfer, conn, localPath, options) {
  return new Promise(resolve => {
    // eslint-disable-next-line no-new
    new Transfer({
      id: 't1',
      remotePath: '/r',
      localPath,
      isDirectory: true,
      conn,
      ...options,
      ws: { s: msg => msg.id.startsWith('transfer:data:') || resolve(msg), close () {} }
    })
  })
}

function download (Transfer, conn, localPath, sftp, fileSession) {
  return folderTransfer(Transfer, conn, localPath, { sftp, fileSession })
}

function tempDir (t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-folder-'))
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}

test('a folder transfer closes the channels a refused exec left open', async t => {
  const Transfer = loadTransfer(t)
  const conn = makeConn((cmd, channel, cb) => cb(new Error('Unable to exec')))

  const msg = await download(Transfer, conn, path.join(tempDir(t), 'r'), { isSshFsFallback: true })
  assert.equal(msg.id, 'transfer:err:t1')
  assert.equal(msg.error.message, 'Unable to exec')
  assert.equal(conn.channels.length, 2)
  assert.ok(conn.channels.every(c => c.destroyed))
})

test('a refused exec retries over SFTP and reports skipped links with the completed transfer', async t => {
  const Transfer = loadTransfer(t)
  const conn = makeConn((cmd, channel, cb) => {
    const channelLimit = Object.assign(new Error('(SSH) Channel open failure: open failed'), { reason: 2 })
    cb(conn.commands.length === 1 ? new Error('Unable to exec') : channelLimit)
  })
  const root = tempDir(t)
  let sentEntries = false
  const sftp = Object.assign(new EventEmitter(), {
    readable: true,
    outgoing: { state: 'open' },
    lstat (path, cb) { cb(null, fs.statSync(root)) },
    realpath (path, cb) { cb(new Error('No such file')) },
    opendir (path, cb) {
      assert.ok(conn.channels.every(c => c.destroyed))
      assert.equal(path, '/r')
      cb(null, Buffer.from(path))
    },
    readdir (handle, cb) {
      if (sentEntries) return cb(Object.assign(new Error('EOF'), { code: 1 }))
      sentEntries = true
      cb(null, [{ filename: 'broken', attrs: { mode: 0o120777 } }])
    },
    close (handle, cb) { cb(null) }
  })
  const localPath = path.join(root, 'download')
  const { Sftp } = require('../../app/server/session-sftp')
  const session = new Sftp({}, null, true)
  session.sftp = sftp
  const msg = await download(Transfer, conn, localPath, sftp, session)
  assert.equal(session.handlesInUse, 0)
  assert.deepEqual(msg, {
    id: 'transfer:end:t1',
    data: { transferred: 0, size: 0, warnings: ['/r/broken: No such file'] }
  })
  assert.ok(fs.statSync(localPath).isDirectory())
})

test('a refused exec cannot mask a later disconnect or retry on a closed subsystem', async t => {
  const Transfer = loadTransfer(t)
  const root = tempDir(t)
  for (const [message, readable, state] of [
    ['No response from server', true, 'open'],
    ['Unable to exec', false, 'open'],
    ['Unable to exec', true, 'closing']
  ]) {
    const conn = makeConn((cmd, channel, cb) => {
      cb(new Error(conn.commands.length === 1 ? 'Unable to exec' : message))
    })
    const unused = t.mock.fn(() => { throw new Error('Unexpected SFTP request') })
    const sftp = { readable, outgoing: { state }, lstat: unused, readdir: unused }
    const msg = await download(Transfer, conn, path.join(root, 'r'), sftp)
    assert.equal(msg.id, 'transfer:err:t1')
    assert.equal(msg.error.message, message)
    assert.equal(unused.mock.callCount(), 0)
  }
})

test('ordinary exec errors propagate without starting an SFTP fallback', async t => {
  const Transfer = loadTransfer(t)
  const conn = makeConn((cmd, channel, cb) => cb(new Error('Connection lost')))
  const localPath = path.join(tempDir(t), 'r')
  const msg = await download(Transfer, conn, localPath, {})
  assert.equal(msg.error.message, 'Connection lost')
  assert.equal(fs.existsSync(localPath), false)
})

test('a pause survives the switch to SFTP, and cancelling a paused retry releases it', async t => {
  const Transfer = loadTransfer(t)
  for (const action of ['resume', 'destroy']) {
    const root = tempDir(t)
    let ready
    const probesFinished = new Promise(resolve => { ready = resolve })
    const conn = makeConn((cmd, channel, cb) => {
      cb(new Error('Unable to exec'))
      if (conn.commands.length === 2) setImmediate(ready)
    })
    const messages = []
    const sftp = Object.assign(new EventEmitter(), {
      readable: true,
      outgoing: { state: 'open' },
      lstat (path, cb) { cb(null, fs.statSync(root)) },
      opendir (path, cb) { cb(null, Buffer.from(path)) },
      readdir (handle, cb) { cb(Object.assign(new Error('EOF'), { code: 1 })) },
      close (handle, cb) { cb(null) }
    })
    let finish
    const finished = new Promise(resolve => { finish = resolve })
    const transfer = new Transfer({
      id: 'paused',
      remotePath: '/r',
      localPath: path.join(root, 'r'),
      isDirectory: true,
      conn,
      sftp,
      ws: {
        s (msg) {
          messages.push(msg.id)
          if (msg.id === 'transfer:end:paused' || msg.id === 'transfer:err:paused') finish()
        },
        close () { finish() }
      }
    })
    transfer.pause()
    await probesFinished
    assert.equal(transfer.activeTransfer.getState().paused, true)
    assert.ok(!messages.includes('transfer:end:paused'))
    transfer[action]()
    await finished
    if (action === 'resume') assert.equal(messages.at(-1), 'transfer:end:paused')
    else {
      await new Promise(resolve => setImmediate(resolve))
      assert.ok(!messages.some(id => id.startsWith('transfer:end:') || id.startsWith('transfer:err:')))
      assert.equal(fs.existsSync(path.join(root, 'r')), false)
    }
  }
})

for (const [platform, archiveCommand] of [
  ['Linux', 'tar -chf - -C "/r" .'],
  ['Windows_NT', 'powershell -NoProfile -Command "& { tar -chf - -C \'/r\' . }"']
]) {
  test('a folder download follows symlinks when creating the tar stream on ' + platform, async t => {
    const Transfer = loadTransfer(t)
    const root = tempDir(t)
    const source = path.join(root, 'source')
    fs.mkdirSync(path.join(source, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(source, 'sub', 'a.txt'), 'hello')
    const conn = makeConn((cmd, channel, cb) => {
      cb(undefined, channel)
      if (cmd === archiveCommand) return Readable.fromWeb(tar.c({ cwd: source }, ['.'])).pipe(channel)
      channel.end(cmd === 'uname -s' ? platform + '\n' : '5\n')
    })

    const msg = await download(Transfer, conn, path.join(root, 'r'))
    assert.equal(conn.commands[0], 'uname -s')
    assert.equal(conn.commands[2], archiveCommand)
    assert.equal(conn.commands.length, 3)
    assert.equal(msg.id, 'transfer:end:t1')
    assert.equal(fs.readFileSync(path.join(root, 'r', 'sub', 'a.txt'), 'utf8'), 'hello')
  })
}

test('folder upload and download round trip small files and tar record padding', async t => {
  const Transfer = loadTransfer(t)
  const root = tempDir(t)
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  fs.mkdirSync(source)
  const sizes = [0, 8474, 524287, 524288, 524289]
  for (const size of sizes) {
    fs.writeFileSync(path.join(source, size + '.txt'), Buffer.alloc(size, 65))
  }
  const chunks = []
  const conn = makeConn((cmd, channel, cb) => {
    if (cmd.startsWith('mkdir ')) {
      channel.stdin = new PassThrough()
      channel.stdin.on('data', chunk => chunks.push(chunk))
      channel.stdin.on('end', () => channel.end())
      channel.resume()
      cb(undefined, channel)
    } else {
      cb(undefined, channel)
      channel.end('Linux\n')
    }
  })
  const upload = await folderTransfer(Transfer, conn, source, { type: 'upload' })
  assert.equal(upload.id, 'transfer:end:t1', upload.error?.message)
  const extract = t.mock.method(tar, 'extract')
  const remote = makeConn((cmd, channel, cb) => {
    cb(undefined, channel)
    if (!cmd.startsWith('tar ')) return channel.end(cmd === 'uname -s' ? 'Linux\n' : '0\n')
    channel.write(Buffer.concat(chunks))
    // A server can send record padding separately after the tar end marker.
    setImmediate(() => channel.end(Buffer.alloc(10240)))
  })
  const result = await download(Transfer, remote, target)
  assert.equal(result.id, 'transfer:end:t1', result.error?.message)
  const flags = extract.mock.calls[0].arguments[0].fs.constants
  if (process.platform === 'win32') {
    assert.ok(!flags.UV_FS_O_FILEMAP)
    assert.ok(fs.constants.UV_FS_O_FILEMAP)
  } else {
    assert.equal(flags.O_NOFOLLOW, fs.constants.O_NOFOLLOW)
  }
  for (const name of fs.readdirSync(source)) {
    assert.deepEqual(fs.readFileSync(path.join(target, name)), fs.readFileSync(path.join(source, name)))
  }
})

test('tar streams propagate missing files, corrupt archives and late source errors', async t => {
  const adapter = require('../../app/lib/tar-stream')
  const cwd = tempDir(t)
  const extract = input => pipeline(input, adapter.x({ cwd, strict: true }))
  await assert.rejects(extract(adapter.c({ cwd }, ['missing'])), { code: 'ENOENT' })
  await assert.rejects(extract(Readable.from([Buffer.from('broken')])), /TAR_BAD_ARCHIVE/)
  const source = tempDir(t)
  fs.writeFileSync(path.join(source, 'a.txt'), 'hello')
  async function * disconnected () {
    yield * tar.create({ cwd: source }, ['a.txt'])
    await new Promise(resolve => setImmediate(resolve))
    throw new Error('connection lost')
  }
  await assert.rejects(extract(disconnected()), /connection lost/)
})
