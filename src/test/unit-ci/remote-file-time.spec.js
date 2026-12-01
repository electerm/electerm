const { test } = require('node:test')
const assert = require('node:assert/strict')
const { FTPError, parseList } = require('basic-ftp')
const FtpClient = require('../../app/server/ftp-client')
const { Ftp } = require('../../app/server/session-ftp')
const { Sftp } = require('../../app/server/session-sftp')

const ms = Date.UTC(2025, 11, 31, 23, 30, 45)
const legacyRow = '-rw-r--r-- 1 owner group 5 Dec 31 23:30 file'

test('FTP listing and stat use the same UTC modification time', async () => {
  const ftp = new Ftp({})
  for (const [row, expectedLookups] of [
    ['type=file;size=5;modify=20251231233045; file', 0],
    [legacyRow, 2]
  ]) {
    let lookups = 0
    const client = {
      list: async () => parseList(row),
      lastMod: async path => {
        assert.equal(path, '/dir/file')
        lookups++
        return new Date(ms)
      }
    }
    const [file] = await ftp.list('/dir', client)
    assert.equal(file.modifyTime, ms)
    assert.equal((await ftp.stat('/dir/file', client)).modifyTime, ms)
    assert.equal(lookups, expectedLookups)
  }
})

test('FTP preserves LIST text when MDTM is unsupported and stops retrying it', async () => {
  const ftp = new Ftp({})
  const client = new FtpClient()
  let lookups = 0
  client.client.list = async () => parseList(legacyRow + '\n' + legacyRow.replace('file', 'other'))
  client.client.lastMod = async () => {
    lookups++
    throw new FTPError({ code: 502, message: 'Not implemented' })
  }
  const files = await ftp.list('/dir', client)
  assert.equal(files.length, 2)
  for (const file of files) {
    assert.equal(file.modifyTime, undefined)
    assert.equal(file.rawModifyTime, 'Dec 31 23:30')
  }
  assert.equal(lookups, 1)
})

test('file display distinguishes a missing SFTP timestamp from the Unix epoch', async () => {
  const { default: time, formatFileTime } = await import('../../client/common/time.js')
  const sftp = new Sftp({})
  sftp.sftp = {
    readdir: (path, cb) => cb(null, [{ filename: 'file', attrs: { mtime: 0 } }])
  }
  const [file] = await sftp.list('/')
  assert.equal(file.modifyTime, 0)
  assert.equal(formatFileTime(file.modifyTime), time(0))
  assert.equal(formatFileTime(file.accessTime), '—')
  assert.equal(formatFileTime(null), '—')
})

test('overwrite timestamps preserve FTP milliseconds and convert SFTP seconds once', async t => {
  const { remoteStatTimes, formatFileTime } = await import('../../client/common/time.js')
  const originalWindow = global.window
  global.window = { translate: () => 'Remote' }
  t.after(() => { global.window = originalWindow })
  assert.equal(remoteStatTimes({ mtime: ms / 1000 }).modifyTime, ms)
  assert.equal(remoteStatTimes({ modifyTime: 1000 }).modifyTime, 1000)
  assert.equal(remoteStatTimes({ atime: 0 }).accessTime, 0)
  assert.equal(remoteStatTimes({ mtime: null }).modifyTime, undefined)
  const legacy = remoteStatTimes({ rawModifyTime: 'Dec 31 23:30' })
  assert.equal(formatFileTime(legacy.modifyTime, legacy.rawModifyTime), 'Dec 31 23:30 (Remote)')
})
