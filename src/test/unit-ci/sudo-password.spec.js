const { test } = require('node:test')
const assert = require('node:assert/strict')
const storage = import('../../client/components/file-transfer/sudo-password.js')

test('shared passwords retain both bookmark labels and put the active connection first', async () => {
  const { passwordSuggestions } = await import('../../client/common/password-suggestions.js')
  const rows = passwordSuggestions([
    { id: 'a', title: 'A', password: 'fixture-secret' },
    { id: 'b', title: 'B', icon: 'icon:ubuntu', color: '#ff9900', password: 'fixture-secret', username: 'ops', host: 'example.org', port: 2200 },
    { id: 'c' }
  ], 'b')
  assert.deepEqual(rows.map(r => r.title), ['B', 'A'])
  assert.equal(rows[0].icon, 'icon:ubuntu')
  assert.equal(rows[0].color, '#ff9900')
  assert.equal(rows[0].hint, 'ops@example.org:2200')
  assert.equal(JSON.stringify(rows).includes('fixture-secret'), false)
})

test('remember only on commit, scoped to server, account and port', async t => {
  const { passwordKey, preparePassword, readPassword } = await storage
  const data = new Map()
  let payload
  global.window = {
    et: {},
    localStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) },
    pre: {
      runGlobalAsync (method, input) {
        if (method === 'safeDecrypt') return payload
        payload = input
        return 'v2:safe:fixture'
      }
    }
  }
  t.after(() => { delete global.window })
  const target = { host: 'host', username: 'user' }
  const key = passwordKey(target)
  const commit = await preparePassword(key, 'fixture-password')
  assert.equal(data.size, 0)
  commit()
  assert.equal(data.get(key), 'v2:safe:fixture')
  assert.equal(await readPassword(passwordKey({ ...target, port: 22 })), 'fixture-password')
  for (const change of [{ host: 'other' }, { port: 2222 }, { username: 'other' }]) {
    const other = passwordKey({ ...target, ...change })
    data.set(other, data.get(key))
    assert.equal(await readPassword(other), '')
  }
  window.pre.runGlobalAsync = (_, input) => input
  await assert.rejects(preparePassword(key, 'new-password'))
  assert.equal(data.get(key), 'v2:safe:fixture')
})
