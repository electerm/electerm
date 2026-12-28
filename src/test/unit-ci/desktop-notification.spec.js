const { test } = require('node:test')
const assert = require('node:assert/strict')

test('markup is escaped only where Electron would pass it to the desktop', async () => {
  const { plainTextBody } = await import('../../client/common/desktop-notification.js')
  const body = '<a href="https://example.com">1 & 2</a>'
  assert.equal(plainTextBody(body, true), '&lt;a href="https://example.com"&gt;1 &amp; 2&lt;/a&gt;')
  assert.equal(plainTextBody(body, false), body)
})
