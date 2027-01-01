const { test } = require('node:test')
const assert = require('node:assert/strict')

test('attachment sizes move to MB once the KB figure rounds to 1024', async () => {
  const { formatSize } = await import('../../client/components/ai/ai-attachments.ts')
  assert.equal(formatSize(1023), '1023 B')
  assert.equal(formatSize(1536), '1.5 KB')
  assert.equal(formatSize(1048524), '1023.9 KB')
  assert.equal(formatSize(1048525), '1.0 MB')
  assert.equal(formatSize(1048575), '1.0 MB')
  assert.equal(formatSize(1048576), '1.0 MB')
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB')
})

test('image attachments respect explicit image types and fall back to known extensions', async () => {
  const { attachmentImageType, readAttachment } = await import('../../client/components/ai/ai-attachments.ts')
  assert.equal(attachmentImageType(new File([], 'photo.JPG')), 'image/jpeg')
  assert.equal(attachmentImageType(new File([], 'README')), '')
  assert.equal(attachmentImageType(new File([], 'file.constructor')), '')
  const svg = new File(['<svg/>'], 'photo.png', { type: 'image/svg+xml' })
  assert.equal(attachmentImageType(svg), 'image/svg+xml')
  await assert.rejects(readAttachment(svg, attachmentImageType(svg)), /Supported image formats/)
})

test('text attachments omit images, reject binary data and truncate at a UTF-8 boundary', async () => {
  const { readAttachment, buildAttachmentsBlock, MAX_ATTACHMENT_FILE_SIZE } = await import('../../client/components/ai/ai-attachments.ts')
  await assert.rejects(readAttachment(new File(['a\0b'], 'binary'), ''), /Choose a text file/)
  const prefix = 'a'.repeat(MAX_ATTACHMENT_FILE_SIZE - 1)
  const file = new File([prefix, '界'], 'a"b.txt')
  const text = await readAttachment(file, '')
  assert.equal(buildAttachmentsBlock([
    { name: 'pasted.png', tempImage: 'staged' },
    { name: file.name, ...text },
    { name: 'file.gif', dataUrl: 'data:image/gif;base64,AAAA' }
  ]), `<file name="a'b.txt" truncated="true">\n${prefix}\n...[truncated]\n</file>`)
})
