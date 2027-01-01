const { test } = require('node:test')
const assert = require('node:assert/strict')

test('JSON parsing preserves falsy values and only falls back for empty or invalid input', async t => {
  const { default: parse } = await import('../../client/common/parse-json-safe.ts')
  const errors = t.mock.method(console, 'error', () => {})
  for (const missing of ['', null, undefined]) {
    assert.equal(parse(missing), missing)
    assert.equal(parse(missing, false), false)
  }
  assert.equal(parse('null', {}), null)
  assert.equal(parse('0', 1), 0)
  assert.equal(errors.mock.callCount(), 0)
  const fallback = []
  assert.equal(parse('{', fallback), fallback)
  assert.equal(parse('{'), '{')
  assert.equal(errors.mock.callCount(), 2)
})

test('widget URL display hides passwords and API keys while keeping other parameters', async () => {
  const { maskUrl } = await import('../../client/common/mask-url.ts')
  assert.equal(maskUrl(null), '')
  assert.equal(maskUrl('ftp://alice:sample@example.org:21'), 'ftp://alice:••••••@example.org:21')
  assert.equal(maskUrl('https://example.org/?apiKey=a&view=1&TOKEN=b#top'), 'https://example.org/?apiKey=••••••&view=1&TOKEN=••••••#top')
})

test('web bookmarks need an HTTP(S) host and a parseable URL', async () => {
  const { parseWebBookmarkUrl } = await import('../../client/common/web-bookmark-url.ts')
  assert.equal(parseWebBookmarkUrl('HTTPS://example.org:443/page').origin, 'https://example.org')
  for (const value of [undefined, '', 'file:///tmp/a', 'https:///path', 'http://example.org:bad']) {
    assert.equal(parseWebBookmarkUrl(value), null)
  }
})
