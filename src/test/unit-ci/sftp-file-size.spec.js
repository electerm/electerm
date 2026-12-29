const { test } = require('node:test')
const assert = require('node:assert/strict')

test('SFTP size defaults to SI and supports IEC and exact bytes (#5012)', async () => {
  const { formatFileSize } = await import('../../client/components/sftp/file-size.js')
  const size = 268435452
  assert.equal(formatFileSize(size), '268.44 MB')
  assert.equal(formatFileSize(size, 'si'), '268.44 MB')
  assert.equal(formatFileSize(size, 'iec'), '256 MiB')
  assert.equal(formatFileSize(size, 'bytes'), '268435452 B')
})

test('SFTP details include exact bytes only once', async () => {
  const { formatFileSize } = await import('../../client/components/sftp/file-size.js')
  assert.equal(formatFileSize('1024', 'iec', true), '1 KiB (1024 B)')
  assert.equal(formatFileSize(1024, 'bytes', true), '1024 B')
  assert.equal(formatFileSize(0, 'si', true), '0 B')
})
