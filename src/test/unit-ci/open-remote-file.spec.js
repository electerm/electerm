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

function leftoverTempFiles () {
  return fs.readdirSync(tmpdir()).filter(f => f.startsWith('electerm-open-'))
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
  assert.equal(session.handlesInUse, 0)
})

test('sftp openWithDefaultApp removes the partial temp file when the download fails', async t => {
  const opened = stubOpen(t)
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
  assert.deepEqual(leftoverTempFiles(), [])
})

test('ftp openWithDefaultApp downloads the raw bytes and opens the temp file', async t => {
  const opened = stubOpen(t)
  const session = new Ftp({}, null, true)
  session.withOperationClient = async handler => handler({
    async downloadTo (localPath, remotePath) {
      assert.equal(remotePath, '/captures/test.pcap')
      fs.writeFileSync(localPath, pcap)
    }
  })
  await session.openWithDefaultApp('/captures/test.pcap', 'test.pcap')
  assert.equal(opened.length, 1)
  assert.deepEqual(fs.readFileSync(opened[0]), pcap)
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
