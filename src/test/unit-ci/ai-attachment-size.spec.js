const { test } = require('node:test')
const assert = require('node:assert/strict')

test('attachment sizes move to MB once the KB figure rounds to 1024', async () => {
  const { formatSize } = await import('../../client/components/ai/ai-attachments.js')
  assert.equal(formatSize(1023), '1023 B')
  assert.equal(formatSize(1536), '1.5 KB')
  assert.equal(formatSize(1048524), '1023.9 KB')
  assert.equal(formatSize(1048525), '1.0 MB')
  assert.equal(formatSize(1048575), '1.0 MB')
  assert.equal(formatSize(1048576), '1.0 MB')
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB')
})
