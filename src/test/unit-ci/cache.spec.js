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
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.ts')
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
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.ts?reload')
  assert.equal(cache.getSize(), 100)
  assert.equal(cache.get('cmd49'), undefined)
  assert.deepEqual(cache.get('cmd149'), [149])
  assert.equal(entries().length, 100)
})

const key = 'ai-cmd-suggestion-cache'

function desktopStorage (t, count) {
  const saved = JSON.stringify(Array.from({ length: count }, (_, i) => ({ key: 'cmd' + i, value: [i] })))
  const localStorage = {
    [key]: saved,
    'term:sess:keep': 'session',
    quota: saved.length,
    getItem (id) { return this[id] },
    removeItem (id) { delete this[id] },
    setItem (id, value) {
      if (value.length > this.quota) throw new DOMException('Storage full', 'QuotaExceededError')
      this[id] = value
    }
  }
  global.window = { localStorage, et: { isWebApp: false }, pre: { runSync: () => 'test-key' } }
  t.after(() => { delete global.window })
  return localStorage
}

test('a cache that grows during encryption cannot evict terminal sessions or block startup', async t => {
  const localStorage = desktopStorage(t, 101)
  const saved = localStorage[key]
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.ts?quota')
  assert.equal(cache.getSize(), 81)
  assert.deepEqual(cache.get('cmd100'), [100])
  assert.equal(localStorage[key], saved)
  assert.equal(localStorage['term:sess:keep'], 'session')

  const sizes = []
  cache.subscribe(() => sizes.push(cache.getSize()))
  cache.set('cmd101', [101])
  assert.deepEqual(sizes, [82])
  assert.equal(localStorage[key], saved)
  assert.equal(localStorage['term:sess:keep'], 'session')

  localStorage.quota = Infinity
  cache.set('cmd102', [102])
  assert.match(localStorage[key], /^enc1:/)
  const { aiSuggestionsCache: reloaded } = await import('../../client/common/cache.ts?recovered')
  assert.equal(reloaded.getSize(), 83)
  assert.deepEqual(reloaded.get('cmd101'), [101])
  assert.deepEqual(reloaded.get('cmd102'), [102])
})

test('clearing suggestions removes the saved cache even if all writes exceed quota', async t => {
  const localStorage = desktopStorage(t, 1)
  localStorage.quota = 0
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.ts?full')
  const sizes = []
  cache.subscribe(() => sizes.push(cache.getSize()))
  const denied = t.mock.method(localStorage, 'removeItem', () => { throw new Error('Removal denied') })
  assert.throws(() => cache.clear(), /Removal denied/)
  assert.equal(cache.getSize(), 1)
  assert.deepEqual(sizes, [])
  denied.mock.restore()

  cache.clear()
  assert.deepEqual(sizes, [0])
  assert.equal(localStorage[key], undefined)
  assert.equal(localStorage['term:sess:keep'], 'session')
  const { aiSuggestionsCache: reloaded } = await import('../../client/common/cache.ts?afterClear')
  assert.equal(reloaded.getSize(), 0)
})

test('a malformed cache row does not hide valid entries that follow it', async t => {
  storage(t, JSON.stringify([null, { key: 'bad', value: 'invalid' }, { key: 'good', value: [1] }]))
  const { aiSuggestionsCache: cache } = await import('../../client/common/cache.ts?malformed')
  assert.equal(cache.get('bad'), undefined)
  assert.deepEqual(cache.get('good'), [1])
})
