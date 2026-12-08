const { test } = require('node:test')
const assert = require('node:assert/strict')

test('MCP bookmark reads redact nested startup credentials and return independent data', async () => {
  const { sanitizeBookmark } = await import('../../client/common/mcp-bookmark.js')
  const bookmark = {
    password: 'login',
    runScripts: [
      { type: 'expect', password: true, response: 'sensitive' },
      { type: 'expect', password: false, response: 'visible' }
    ],
    nested: { runScripts: [{ script: 'command', password: 'legacy' }] }
  }
  const safe = sanitizeBookmark(bookmark)
  assert.equal(safe.hasRunScripts, true)
  assert.equal(Object.hasOwn(safe, 'password'), false)
  assert.deepEqual(safe.runScripts, [
    { type: 'expect', password: true },
    { type: 'expect', password: false, response: 'visible' }
  ])
  assert.deepEqual(safe.nested.runScripts, [{ script: 'command' }])
  safe.runScripts[1].response = 'changed'
  assert.equal(bookmark.runScripts[0].response, 'sensitive')
  assert.equal(bookmark.runScripts[1].response, 'visible')
})
