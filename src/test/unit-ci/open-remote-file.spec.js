// runtime-constants (via ../common/log) can only load its package.json with the
// dev flag outside a packaged app -- see log-debug-level.spec.js
process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { Readable } = require('node:stream')
const { tmpdir } = require('node:os')
const { basename } = require('node:path')
const { fsExport } = require('../../app/lib/fs')
const { Sftp } = require('../../app/server/session-sftp')
const { Ftp } = require('../../app/server/session-ftp')

// pcap little-endian magic, invalid UTF-8 on purpose: decoding it as text
// replaces these bytes with U+FFFD and Wireshark rejects the file
const pcap = Buffer.from([
  0xd4, 0xc3, 0xb2, 0xa1,
  0x02, 0x00, 0x04, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01
])

function stubOpen (t) {
  const opened = []
  const original = fsExport.openFile
  fsExport.openFile = async p => {
    opened.push(p)
  }
  t.after(() => {
    fsExport.openFile = original
    for (const p of opened) fs.rmSync(p, { force: true })
  })
  return opened
}

function checkPrivateCopy (path) {
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path).mode & 0o777, 0o600)
  }
}

test('sftp openWithDefaultApp writes the exact remote bytes before opening', async t => {
  const opened = stubOpen(t)
  const session = new Sftp({}, null, true)
  session.sftp = {
    maxOpenHandles: Infinity,
    createReadStream (path) {
      assert.equal(path, '/captures/test.pcap')
      return Readable.from([pcap.subarray(0, 7), pcap.subarray(7)])
    }
  }
  await session.openWithDefaultApp('/captures/test.pcap', 'test.pcap')
  assert.equal(opened.length, 1)
  assert.match(basename(opened[0]), /^electerm-open-.+-test\.pcap$/)
  assert.deepEqual(fs.readFileSync(opened[0]), pcap)
  checkPrivateCopy(opened[0])
  assert.equal(session.handlesInUse, 0)
  session.kill()
  assert.equal(fs.existsSync(opened[0]), false)
})

test('sftp openWithDefaultApp removes the partial temp file when the download fails', async t => {
  const opened = stubOpen(t)
  const writes = t.mock.method(fs, 'createWriteStream')
  const session = new Sftp({}, null, true)
  session.sftp = {
    maxOpenHandles: Infinity,
    createReadStream () {
      return new Readable({
        read () {
          this.push(pcap.subarray(0, 8))
          this.destroy(new Error('connection lost'))
        }
      })
    }
  }
  await assert.rejects(
    session.openWithDefaultApp('/captures/test.pcap', 'test.pcap'),
    /connection lost/
  )
  assert.equal(opened.length, 0)
  assert.equal(session.handlesInUse, 0)
  const [copy] = writes.mock.calls[0].arguments
  assert.equal(fs.existsSync(copy), false)
})

test('ftp openWithDefaultApp downloads the raw bytes and opens the temp file', async t => {
  const opened = stubOpen(t)
  const session = new Ftp({}, null, true)
  session.withOperationClient = async handler => handler({
    async downloadTo (output, remotePath) {
      assert.equal(remotePath, '/captures/test.pcap')
      output.end(pcap)
    }
  })
  await session.openWithDefaultApp('/captures/test.pcap', 'test.pcap')
  assert.equal(opened.length, 1)
  assert.deepEqual(fs.readFileSync(opened[0]), pcap)
  checkPrivateCopy(opened[0])
  session.kill()
  assert.equal(fs.existsSync(opened[0]), false)
})

test('a failed launch removes its copy without disturbing other opens', async t => {
  const opened = stubOpen(t)
  const session = new Sftp({})
  session.sftp = { createReadStream: () => Readable.from([pcap]) }
  await session.openWithDefaultApp('/test.pcap', 'test.pcap')
  fsExport.openFile = async path => {
    opened.push(path)
    throw new Error('No application associated')
  }
  await assert.rejects(session.openWithDefaultApp('/test.pcap', 'test.pcap'), /No application/)
  assert.equal(fs.existsSync(opened[1]), false)
  fs.appendFileSync(opened[0], 'edited')
  session.kill()
  assert.equal(fs.existsSync(opened[0]), true)
})

test('a same-size edit in the download timestamp tick survives session close', async t => {
  const opened = stubOpen(t)
  const session = new Sftp({})
  session.sftp = { createReadStream: () => Readable.from([pcap]) }
  const edited = Buffer.alloc(pcap.length, 1)
  // Simulate a filesystem that rounds all current timestamps to one minute.
  const stat = fs.lstatSync
  const tick = ms => Math.floor(ms / 60000)
  t.mock.method(fs, 'lstatSync', (...args) => {
    const info = stat(...args)
    if (info) {
      info.mtimeMs = tick(info.mtimeMs)
      info.ctimeMs = tick(info.ctimeMs)
    }
    return info
  })
  fsExport.openFile = async path => {
    opened.push(path)
    fs.writeFileSync(path, edited)
  }
  await session.openWithDefaultApp('/test.pcap', 'test.pcap')
  session.kill()
  assert.deepEqual(fs.readFileSync(opened[0]), edited)
})

test('closing during launch keeps the file until the launcher finishes', async t => {
  const opened = stubOpen(t)
  const session = new Sftp({})
  session.sftp = { createReadStream: () => Readable.from([pcap]) }
  fsExport.openFile = async path => {
    opened.push(path)
    session.kill()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(fs.readFileSync(path), pcap)
  }
  await session.openWithDefaultApp('/test.pcap', 'test.pcap')
  assert.equal(fs.existsSync(opened[0]), false)
})

test('desktop worker shutdown lets the viewer read the copy and removes it before exit', t => {
  const { spawnSync } = require('node:child_process')
  const { join } = require('node:path')
  const dir = fs.mkdtempSync(join(tmpdir(), 'open-worker-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const child = spawnSync(process.execPath, ['-e', `
    const port = process.parentPort = new (require('node:events').EventEmitter)()
    port.postMessage = () => {}
    require('./session-server')
    const session = new (require('./session-sftp').Sftp)({})
    require('./global-state').setSession(session.pid, session)
    session.sftp = { createReadStream: () => require('node:stream').Readable.from(['bytes']) }
    require('../lib/fs').fsExport.openFile = async path => {
      await new Promise(resolve => setImmediate(resolve))
      port.emit('message', { data: { type: 'stop-session' } })
      await new Promise(resolve => setImmediate(resolve))
      console.log('opened', require('node:fs').readFileSync(path, 'utf8'))
    }
    session.openWithDefaultApp('/test.pcap', 'test.pcap')
  `], {
    cwd: join(__dirname, '../../app/server'),
    env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir },
    encoding: 'utf8',
    timeout: 10000
  })
  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stdout, /opened bytes/)
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('electerm-open-')), [])
})

test('closing the session during an FTP download removes the partial copy and skips launch', async t => {
  const opened = stubOpen(t)
  const writes = t.mock.method(fs, 'createWriteStream')
  const session = new Ftp({})
  session.withOperationClient = async handler => handler({
    async downloadTo (output) {
      output.write(pcap)
      session.kill()
    }
  })
  await assert.rejects(session.openWithDefaultApp('/test.pcap', 'test.pcap'))
  assert.equal(opened.length, 0)
  const [copy] = writes.mock.calls[0].arguments
  assert.equal(fs.existsSync(copy), false)
})

test('Open is available on FTP and native SFTP, including single-handle servers, but not SSH fallback', async t => {
  const ftp = new Ftp({})
  ftp.testConnection = async () => {}
  t.after(() => ftp.kill())
  const account = { returnAccount: true }
  assert.equal((await ftp.connect({}, account)).canOpenFile, true)
  const session = new Sftp({})
  session.client = { config: {} }
  session.remoteInitSftp = async () => {}
  session.sftp = { maxOpenHandles: 1 }
  assert.equal((await session.connect({}, account)).canOpenFile, true)
  session.initSshFsFallback({})
  assert.equal((await session.connect({}, account)).canOpenFile, false)
  await assert.rejects(session.openWithDefaultApp('/test.pcap', 'test.pcap'), /requires SFTP/)
})

test('openWithDefaultApp keeps temp files inside the temp folder for hostile names', async t => {
  const opened = stubOpen(t)
  const session = new Sftp({}, null, true)
  session.sftp = {
    maxOpenHandles: Infinity,
    createReadStream () {
      return Readable.from([pcap])
    }
  }
  await session.openWithDefaultApp('/captures/evil.pcap', '../../../evil.pcap')
  assert.equal(opened.length, 1)
  assert.ok(opened[0].startsWith(tmpdir() + require('node:path').sep))
  assert.equal(basename(opened[0]).includes('..' + require('node:path').sep), false)
  assert.deepEqual(fs.readFileSync(opened[0]), pcap)
})
