const { test } = require('node:test')
const assert = require('node:assert/strict')

test('MCP autorun uses the remembered key across launches', async t => {
  const values = new Map()
  global.window = {
    et: { isWebApp: true },
    localStorage: {
      getItem: key => values.get(key),
      setItem: (key, value) => values.set(key, value)
    }
  }
  t.after(() => { delete global.window })
  const { getOrCreateApiKey, rememberApiKey } = await import('../../client/common/widget-api-key.js')
  const keyForLaunch = snapshot => getOrCreateApiKey('mcp-server', 'apiKey', snapshot)

  assert.equal(keyForLaunch('legacy-key'), 'legacy-key')
  assert.equal(keyForLaunch(''), 'legacy-key')
  rememberApiKey('mcp-server', 'apiKey', 'replacement-key')
  assert.equal(keyForLaunch('legacy-key'), 'replacement-key')
  assert.equal(keyForLaunch(''), 'replacement-key')

  values.clear()
  const generated = keyForLaunch('')
  assert.match(generated, /^ett_.+/)
  assert.equal(keyForLaunch(''), generated)
})
