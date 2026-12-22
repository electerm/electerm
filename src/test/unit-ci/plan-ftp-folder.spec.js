const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const FtpClient = require('../../app/server/ftp-client')

let planFtpFolder
before(async () => {
  planFtpFolder = (await import('../../client/components/file-transfer/plan-ftp-folder.js')).default
})

test('FTP rejects colliding destinations across file batches and folders', () => {
  const small = { name: 'a*b.txt', size: 10 }
  const large = { name: 'a_b.txt', size: 1024 * 1024 }
  const folder = { name: 'a?b.txt', isDirectory: true }
  for (const entries of [[small, large], [large, folder], [small, folder]]) {
    assert.throws(() => planFtpFolder(entries, '/out'), /Duplicate FTP destination: \/out\/a_b\.txt/)
  }
})

test('FTP checks for collisions after truncation and on case-insensitive downloads', () => {
  const stem = '中'.repeat(90)
  const names = [stem + '1.txt', stem + '2.txt'].map(name => ({ name }))
  assert.throws(() => planFtpFolder(names, '/out'), /Duplicate FTP destination/)
  const mixed = [{ name: 'A*b' }, { name: 'a_b' }]
  assert.throws(() => planFtpFolder(mixed, 'C:\\out', true), /Duplicate FTP destination/)
  for (const pair of [['σ*', 'ς_'], ['é*', 'e\u0301_'], ['i\u0307*', 'I\u0307_']]) {
    const entries = pair.map(name => ({ name, size: 1 }))
    assert.throws(() => planFtpFolder(entries, '/out', true), /Duplicate FTP destination/)
  }
  assert.equal(planFtpFolder(mixed, '/out', false).largeFiles.length, 2)
})

test('FTP keeps original sources and uses checked destinations in every batch', () => {
  const small = { name: 'a*b', size: 1 }
  const large = { name: 'large', size: 1024 * 1024 }
  const folder = { name: 'folder?', isDirectory: true }
  assert.deepEqual(planFtpFolder([small, large, folder], '/out'), {
    smallFiles: [{ file: small, destination: '/out/a_b' }],
    largeFiles: [{ file: large, destination: '/out/large' }],
    folders: [{ file: folder, destination: '/out/folder_' }]
  })
})

test('FTP refuses lossy destination encodings before uploading or creating folders', async t => {
  const client = new FtpClient()
  t.after(() => client.close())
  const writes = []
  client.client.ensureDir = path => writes.push(path)
  client.client.uploadFrom = (source, path) => writes.push(path)
  client.setEncoding('gbk')
  for (const name of ['emoji😀', 'emoji😃']) {
    await assert.rejects(client.uploadFrom('source', name), /Cannot represent FTP destination in gbk/)
    await assert.rejects(client.ensureDir(name), /Cannot represent FTP destination in gbk/)
  }
  assert.deepEqual(writes, [])
  await client.uploadFrom('source', '中文.txt')
  assert.equal(client.decodeString(writes[0]), '中文.txt')
})

test('FTP preserves ASCII writes when the saved codec is unavailable', async t => {
  const client = new FtpClient()
  t.after(() => client.close())
  client.setEncoding('iso-2022-jp')
  client.client.ensureDir = path => path
  client.client.uploadFrom = (source, path) => path
  assert.equal(await client.ensureDir('/data'), '/data')
  assert.equal(await client.uploadFrom('source', '/data/report.txt'), '/data/report.txt')
  await assert.rejects(client.uploadFrom('source', '/data/😀.txt'))
})
