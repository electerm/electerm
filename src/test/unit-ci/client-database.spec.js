const { before, afterEach, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

let db
before(async () => {
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === './error-handler') {
        return { shortCircuit: true, url: 'data:text/javascript,export default error => window.onError(error)' }
      }
      if (context.parentURL?.endsWith('/common/db.ts')) return resolveClientImport(name, context, next)
      return next(name, context)
    }
  })
  try {
    db = await import('../../client/common/db.ts')
  } finally {
    hook.deregister()
  }
})
afterEach(() => { delete global.window })

test('a complete startup batch requires one host request, or none with a prefetched batch', async t => {
  const bookmarks = { rows: [{ _id: '1' }, { _id: 1 }], order: [1, '1'] }
  const batch = { tables: { bookmarks }, lastDataUpdateTime: 5 }
  const runGlobalAsync = t.mock.fn(async () => batch)
  global.window = { pre: { runGlobalAsync } }
  const expected = { bookmarks: [{ id: 1 }, { id: '1' }], lastDataUpdateTime: 5 }
  assert.deepEqual(await db.fetchInitDataAll(['bookmarks'], Promise.resolve(batch)), expected)
  assert.equal(runGlobalAsync.mock.callCount(), 0)
  assert.deepEqual(await db.fetchInitDataAll(['bookmarks']), expected)
  assert.deepEqual(runGlobalAsync.mock.calls.map(call => call.arguments), [['loadInitData', ['bookmarks']]])
})

test('an older host falls back to separate table, order and update time reads', async () => {
  global.window = {
    pre: {
      async runGlobalAsync (method, table, operation, query) {
        if (method === 'loadInitData') return undefined
        if (table === 'bookmarks' && operation === 'find') return [{ _id: 2 }, { _id: 'a' }]
        if (query._id === 'bookmarks:order') return { value: ['a', 2] }
        if (query._id === 'lastDataUpdateTime') return { value: 11 }
        throw new Error('Unexpected request')
      }
    }
  }
  assert.deepEqual(await db.fetchInitDataAll(['bookmarks']), {
    bookmarks: [{ id: 'a' }, { id: 2 }],
    lastDataUpdateTime: 11
  })
})

test('saved chat attachments are copied into exactly one subsequent watcher baseline', async () => {
  const stored = { name: 'screenshot.png', size: 16, imageFile: 'saved.image' }
  const entry = { id: 'turn', chatSessionId: 'session', attachments: [{ name: stored.name, size: stored.size, tempImage: 'paste' }] }
  global.window = { pre: { runGlobalAsync: async () => ({ attachments: [{ ...stored }] }) } }
  const turn = await db.saveChatImageTurn(entry)
  turn.attachments[0].name = 'changed'
  assert.deepEqual(db.chatHistoryBaseline([]), [{ ...entry, attachments: [stored] }])
  assert.deepEqual(db.chatHistoryBaseline([]), [])
})
