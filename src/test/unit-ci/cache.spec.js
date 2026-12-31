const { test } = require('node:test')
const assert = require('node:assert/strict')

function storage (t, saved) {
  const localStorage = {
    getItem: () => saved,
    setItem: (key, value) => { saved = value }
  }
  global.window = { localStorage, et: { isWebApp: true } }
  t.after(() => { delete global.window })
  return () => JSON.parse(saved)
}

test('AI suggestions evict the oldest 20 commands and persist the remaining entries', async t => {
  const entries = storage(t)
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.js')
  for (let i = 0; i < 100; i++) cache.set('cmd' + i, [i])
  assert.equal(cache.getSize(), 100)
  cache.set('cmd100', [100])
  assert.equal(cache.getSize(), 81)
  assert.equal(cache.get('cmd19'), undefined)
  assert.deepEqual(cache.get('cmd20'), [20])
  assert.deepEqual(cache.get('cmd100'), [100])
  assert.equal(entries().length, 81)
})

test('loading a previously oversized cache keeps only the newest commands', async t => {
  const entries = storage(t, JSON.stringify(Array.from({ length: 150 }, (_, i) => ({ key: 'cmd' + i, value: [i] }))))
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.js?reload')
  assert.equal(cache.getSize(), 100)
  assert.equal(cache.get('cmd49'), undefined)
  assert.deepEqual(cache.get('cmd149'), [149])
  assert.equal(entries().length, 100)
})
