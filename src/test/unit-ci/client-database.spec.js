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

test('fallback readers preserve explicitly shadowed IDs', async () => {
  const row = { _id: 1, id: undefined }
  global.window = { pre: { runGlobalAsync: async (method, name, operation) => operation === 'find' ? [row] : row } }
  assert.deepEqual(await db.findOne('bookmarks', 1), { id: undefined })
  assert.deepEqual(await db.find('bookmarks'), [{ id: undefined }])
})

test('a zero or empty ID must never select every row for removal', async t => {
  const runGlobalAsync = t.mock.fn(async () => {})
  global.window = { pre: { runGlobalAsync } }
  for (const id of [0, '', 7]) await db.remove('bookmarks', id)
  assert.deepEqual(runGlobalAsync.mock.calls.map(call => call.arguments.slice(3)), [
    [{ _id: 0 }, { multi: false }],
    [{ _id: '' }, { multi: false }],
    [{ _id: 7 }, { multi: false }]
  ])
})

test('a shadowed row ID never sends an unscoped watcher removal', async t => {
  const runGlobalAsync = t.mock.fn(async () => [{ _id: 1, id: undefined }])
  global.window = { pre: { runGlobalAsync } }
  const [row] = await db.find('bookmarks')
  await db.remove('bookmarks', row.id)
  assert.equal(runGlobalAsync.mock.callCount(), 1)
  // The original one-argument JS call still means clear the collection.
  await db.remove('bookmarks')
  assert.deepEqual(runGlobalAsync.mock.calls[1].arguments, ['dbAction', 'bookmarks', 'remove', {}, { multi: true }])
})

test('local address bookmarks store the row directly and scalar data keeps its value wrapper', async t => {
  const runGlobalAsync = t.mock.fn(async () => {})
  global.window = { pre: { runGlobalAsync } }
  await db.update('a', { path: '/tmp' }, 'addressBookmarksLocal', false)
  await db.update('bookmarks:order', [1, '2'])
  assert.deepEqual(runGlobalAsync.mock.calls.map(call => call.arguments.slice(1)), [
    ['addressBookmarksLocal', 'update', { _id: 'a' }, { $set: { path: '/tmp' } }, { upsert: false }],
    ['data', 'update', { _id: 'bookmarks:order' }, { $set: { value: [1, '2'] } }, { upsert: true }]
  ])
})
