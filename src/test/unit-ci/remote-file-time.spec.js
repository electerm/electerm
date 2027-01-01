const { test } = require('node:test')
const assert = require('node:assert/strict')
const { FTPError, parseList } = require('basic-ftp')
const FtpClient = require('../../app/server/ftp-client')
const { Ftp } = require('../../app/server/session-ftp')
const { Sftp } = require('../../app/server/session-sftp')

const ms = Date.UTC(2025, 11, 31, 23, 30, 45)
const legacyRow = '-rw-r--r-- 1 owner group 5 Dec 31 23:30 file'

test('FTP listing returns immediately available times and stat resolves legacy times on demand', async () => {
  const ftp = new Ftp({})
  for (const [row, expectedLookups] of [
    ['type=file;size=5;modify=20251231233045; file', 0],
    [legacyRow, 1]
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
    assert.equal(lookups, 0)
    assert.equal(file.modifyTime, expectedLookups ? undefined : ms)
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
  assert.equal(lookups, 0)
  for (const file of files) {
    const stat = await ftp.stat('/dir/' + file.name, client)
    assert.equal(stat.rawModifyTime, file.rawModifyTime)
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

test('a 1,000-entry legacy FTP listing needs one LIST and no MDTM commands', async () => {
  let lists = 0
  const entries = Array.from({ length: 1000 }, (_, i) => legacyRow + i).join('\n')
  const client = {
    list: async () => {
      lists++
      return parseList(entries)
    },
    lastMod: () => assert.fail('directory listing requested MDTM')
  }
  const files = await new Ftp({}).list('/dir', client)
  assert.equal(lists, 1)
  assert.equal(files.length, 1000)
  assert.equal(files[999].rawModifyTime, 'Dec 31 23:30')
})

test('legacy FTP wall-clock dates sort both ways while retaining their remote label', async () => {
  const { compareModifyTimes, ftpListTimeSortKey } = await import('../../client/common/file-modify-time-sort.ts')
  const dates = ['Jun 11 2025', 'Jan 12 2024', 'Jan 12 2024']
  const rows = dates.map((date, i) => legacyRow.replace('Dec 31 23:30', date) + i).join('\n')
  const files = await new Ftp({}).list('/dir', { list: async () => parseList(rows) })
  for (const file of files) {
    file.modifyTimeSortKey = ftpListTimeSortKey(file.rawModifyTime)
    assert.equal(file.modifyTime, undefined)
  }
  assert.deepEqual(files.sort(compareModifyTimes).map(f => f.name), ['file1', 'file2', 'file0'])
  assert.deepEqual(files.sort((a, b) => compareModifyTimes(b, a)).map(f => f.name), ['file0', 'file1', 'file2'])
  const today = new Date('2026-01-02T00:00:00Z')
  assert.ok(ftpListTimeSortKey('Dec 31 23:30', today) < ftpListTimeSortKey('Jan 1 00:00', today))
  assert.equal(ftpListTimeSortKey('12-31-25 11:30PM'), ftpListTimeSortKey('2025-12-31 23:30'))
  assert.equal(ftpListTimeSortKey('??'), undefined)
})

test('FTP sorting rejects invalid calendar fields and preserves a zero timestamp', async () => {
  const { compareModifyTimes, ftpListTimeSortKey } = await import('../../client/common/file-modify-time-sort.ts')
  const today = new Date('2026-06-01T00:00:00Z')
  for (const raw of [undefined, '', 'Feb 29 12:00', '31 Apr 2025', '2025/13/01 01:00', '12-31-25 12:60PM']) {
    assert.equal(ftpListTimeSortKey(raw, today), undefined)
  }
  assert.equal(ftpListTimeSortKey('29 Feb 2024'), Date.UTC(2024, 1, 29))
  assert.equal(ftpListTimeSortKey('01-01-70 12:00AM'), 0)
  assert.equal(compareModifyTimes({ modifyTime: 0, modifyTimeSortKey: 99 }, { modifyTimeSortKey: 1 }), -1)
  assert.equal(compareModifyTimes({}, { modifyTime: 0 }), 1)
})
