const { before, test } = require('node:test')
const assert = require('node:assert/strict')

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

test('FTP checks for collisions after truncation and on Windows local downloads', () => {
  const stem = '中'.repeat(90)
  const names = [stem + '1.txt', stem + '2.txt'].map(name => ({ name }))
  assert.throws(() => planFtpFolder(names, '/out'), /Duplicate FTP destination/)
  const mixed = [{ name: 'A*b' }, { name: 'a_b' }]
  assert.throws(() => planFtpFolder(mixed, 'C:\\out', true), /Duplicate FTP destination/)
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
