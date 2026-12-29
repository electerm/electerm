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
  assert.throws(() => planFtpFolder(mixed, 'C:\\out', { windows: true }), /Duplicate FTP destination/)
  for (const pair of [['σ*', 'ς_'], ['é*', 'e\u0301_'], ['i\u0307*', 'I\u0307_']]) {
    const entries = pair.map(name => ({ name, size: 1 }))
    for (const platform of [{ windows: true }, { mac: true }]) {
      assert.throws(() => planFtpFolder(entries, '/out', platform), /Duplicate FTP destination/)
    }
  }
  assert.equal(planFtpFolder(mixed, '/out').largeFiles.length, 2)
})

test('Windows FTP downloads escape short aliases before checking for duplicates', () => {
  const entries = [
    { name: 'package-lock.json.', size: 1 },
    { name: 'PACKAG~1.JSO', size: 2000000 },
    { name: 'Folder~2.', isDirectory: true }
  ]
  const options = { windows: true }
  const plan = planFtpFolder(entries, 'C:\\out', options)
  assert.equal(plan.smallFiles[0].destination, 'C:\\out\\package-lock.json')
  assert.equal(plan.largeFiles[0].destination, 'C:\\out\\PACKAG_1.JSO')
  assert.equal(plan.folders[0].destination, 'C:\\out\\Folder_2')
  assert.equal(planFtpFolder(entries, '/out').largeFiles[0].destination, '/out/PACKAG~1.JSO')
  entries.push({ name: 'packag_1.jso', size: 1 })
  assert.throws(() => planFtpFolder(entries, 'C:\\out', options), /Duplicate FTP destination/)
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

test('FTP sanitizes incoming names inside the literal destination directory', () => {
  const base = '/C:\\notes'
  const plan = planFtpFolder([{ name: 'a:b', size: 1 }, { name: 'folder', isDirectory: true }], base)
  assert.equal(plan.smallFiles[0].destination, base + '/a_b')
  assert.equal(plan.folders[0].destination, base + '/folder')
})
