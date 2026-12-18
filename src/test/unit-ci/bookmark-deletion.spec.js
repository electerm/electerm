const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const reviewed = {
  bookmarks: [{ id: 'a', host: 'first' }, { id: 'b', host: 'second' }],
  groups: [{ id: 'default', bookmarkIds: ['a', 'keep', 'b'] }]
}

async function setup (t, adapter, dec = text => text.slice(4)) {
  const root = mkdtempSync(join(tmpdir(), 'electerm-bookmark-delete-'))
  const previous = process.env.DATA_PATH
  process.env.DATA_PATH = root
  const { dbAction, close, tables } = require('../../app/lib/' + adapter).createDb(root, 'user', {
    enc: text => 'enc:' + text,
    dec
  })
  t.after(async () => {
    // NeDB starts loading every table, including those this test never reads.
    if (adapter === 'nedb') await Promise.all(tables.map(table => dbAction(table, 'find', {})))
    if (previous === undefined) delete process.env.DATA_PATH
    else process.env.DATA_PATH = previous
    close?.()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await dbAction('bookmarks', 'insert', [
    ...reviewed.bookmarks.map(({ id, host }) => ({ _id: id, host })),
    { _id: 'keep', host: 'other' }
  ])
  await dbAction('bookmarkGroups', 'insert', { _id: 'default', bookmarkIds: reviewed.groups[0].bookmarkIds })
  return {
    dbAction,
    path: join(root, 'users', 'user', 'electerm.db'),
    ids: async () => (await dbAction('bookmarks', 'find', {})).map(row => row._id).sort(),
    members: async () => (await dbAction('bookmarkGroups', 'findOne', { _id: 'default' })).bookmarkIds
  }
}

for (const adapter of ['sqlite', 'nedb']) {
  test(adapter + ' refuses to delete unreadable records inferred to be local', async t => {
    const { dbAction, ids } = await setup(t, adapter, () => 'invalid-json')
    const { toItems } = await import('../../client/common/init-data.js')
    await dbAction('bookmarks', 'insert', { _id: 'desk', type: 'rdp', host: 'remote' })
    const row = await dbAction('bookmarks', 'findOne', { _id: 'desk' })
    const snapshot = { bookmarks: toItems([row]), groups: [] }
    await assert.rejects(dbAction('bookmarks', 'deleteReviewed', snapshot), /unreadable/)
    assert.ok((await ids()).includes('desk'))
  })

  test(adapter + ' compares legacy passwords as displayed by the renderer', async t => {
    const { dbAction, ids } = await setup(t, adapter)
    const { toItems } = await import('../../client/common/init-data.js')
    const row = { _id: 'legacy', type: 'rdp', passwordEncrypted: true, password: 'bcd' }
    await dbAction('bookmarks', 'insert', row)
    const bookmarks = toItems([row])
    assert.equal(bookmarks[0].password, 'aaa')
    await dbAction('bookmarks', 'deleteReviewed', { bookmarks, groups: [] })
    assert.deepEqual(await ids(), ['a', 'b', 'keep'])
  })

  test(adapter + ' verifies every target before deleting and serializes concurrent writes', async t => {
    const { dbAction, ids, members } = await setup(t, adapter)
    const order = { _id: 'bookmarks:order' }
    await dbAction('data', 'insert', { ...order, value: ['keep', 'a', 'b'] })
    const stale = { ...reviewed, bookmarks: [reviewed.bookmarks[0], { id: 'b', host: 'old' }] }
    await assert.rejects(dbAction('bookmarks', 'deleteReviewed', stale), /changed/)
    assert.deepEqual(await ids(), ['a', 'b', 'keep'])
    assert.deepEqual(await members(), ['a', 'keep', 'b'])

    const deletion = dbAction('bookmarks', 'deleteReviewed', reviewed)
    const afterDeletion = dbAction('data', 'findOne', order)
    const replace = dbAction('bookmarks', 'insert', { _id: 'a', host: 'replacement' })
    const reorder = dbAction('data', 'update', order, { $set: { value: ['a', 'keep'] } })
    assert.deepEqual(await deletion, { deleted: 2 })
    assert.deepEqual((await afterDeletion).value, ['keep'])
    await Promise.all([replace, reorder])
    assert.deepEqual((await dbAction('data', 'findOne', order)).value, ['a', 'keep'])
    assert.deepEqual(await ids(), ['a', 'keep'])
    assert.equal((await dbAction('bookmarks', 'findOne', { _id: 'a' })).host, 'replacement')
    assert.deepEqual(await members(), ['keep'])
  })

  test(adapter + ' rejects a new category reference absent from the preview', async t => {
    const { dbAction, ids, members } = await setup(t, adapter)
    await dbAction('bookmarkGroups', 'insert', { _id: 'new', bookmarkIds: ['b'] })
    await assert.rejects(dbAction('bookmarks', 'deleteReviewed', reviewed), /changed/)
    assert.deepEqual(await ids(), ['a', 'b', 'keep'])
    assert.deepEqual(await members(), ['a', 'keep', 'b'])
  })

  test(adapter + ' finishes a pending replacement before checking the reviewed value', async t => {
    const { dbAction } = await setup(t, adapter)
    const replace = dbAction('bookmarks', 'insert', { _id: 'a', host: 'replacement' })
    const deletion = dbAction('bookmarks', 'deleteReviewed', reviewed)
    await Promise.all([replace, assert.rejects(deletion, /changed/)])
    assert.equal((await dbAction('bookmarks', 'findOne', { _id: 'a' })).host, 'replacement')
  })
}

test('NeDB restores the reviewed records if a later removal fails', async t => {
  const { dbAction, ids, members } = await setup(t, 'nedb')
  const { withBookmarkDeletion } = require('../../app/lib/bookmark-deletion')
  const failSecond = withBookmarkDeletion(async (table, op, ...args) => {
    if (op === 'remove' && args[0]._id === 'b') throw new Error('blocked')
    return dbAction(table, op, ...args)
  })
  await assert.rejects(failSecond('bookmarks', 'deleteReviewed', reviewed), /blocked/)
  assert.deepEqual(await ids(), ['a', 'b', 'keep'])
  assert.deepEqual(await members(), ['a', 'keep', 'b'])
})

test('NeDB restores the previous order when persisting the in-memory reorder fails', async t => {
  const { dbAction, ids, members } = await setup(t, 'nedb')
  const { withBookmarkDeletion } = require('../../app/lib/bookmark-deletion')
  const order = { _id: 'bookmarks:order', value: ['b', 'keep', 'a'] }
  await dbAction('data', 'insert', order)
  const failOrder = withBookmarkDeletion(async (table, op, ...args) => {
    const result = await dbAction(table, op, ...args)
    if (table === 'data' && op === 'update') throw new Error('order write failed')
    return result
  })
  await assert.rejects(failOrder('bookmarks', 'deleteReviewed', reviewed), /order write failed/)
  assert.deepEqual(await ids(), ['a', 'b', 'keep'])
  assert.deepEqual(await members(), ['a', 'keep', 'b'])
  assert.deepEqual(await dbAction('data', 'findOne', { _id: order._id }), order)
})

test('SQLite rejects unreviewed references to the stored text key of a numeric bookmark', async t => {
  const { dbAction } = await setup(t, 'sqlite')
  await dbAction('bookmarks', 'insert', { _id: 9, host: 'legacy' })
  const row = await dbAction('bookmarks', 'findOne', { _id: 9 })
  await dbAction('bookmarkGroups', 'insert', { _id: 'other', bookmarkIds: [row._id] })
  const snapshot = { bookmarks: [{ id: 9, host: 'legacy' }], groups: [] }
  await assert.rejects(dbAction('bookmarks', 'deleteReviewed', snapshot), /changed/)
  await dbAction('bookmarkGroups', 'insert', { _id: 'other', bookmarkIds: [9] })
  snapshot.bookmarks[0].id = row._id
  await assert.rejects(dbAction('bookmarks', 'deleteReviewed', snapshot), /changed/)
  assert.deepEqual(await dbAction('bookmarks', 'findOne', { _id: 9 }), row)
})

test('SQLite preserves bookmark order when another reader blocks commit', async t => {
  const { dbAction, path, ids, members } = await setup(t, 'sqlite')
  const order = { _id: 'bookmarks:order', value: ['b', 'keep', 'a'] }
  await dbAction('data', 'insert', order)
  const reader = new DatabaseSync(path)
  try {
    reader.exec('BEGIN; SELECT * FROM bookmarks')
    await assert.rejects(dbAction('bookmarks', 'deleteReviewed', reviewed), /locked/)
  } finally {
    reader.close()
  }
  assert.deepEqual(await ids(), ['a', 'b', 'keep'])
  assert.deepEqual(await members(), ['a', 'keep', 'b'])
  assert.deepEqual(await dbAction('data', 'findOne', { _id: order._id }), order)
})

test('SQLite rolls back category changes and earlier deletes when one delete fails', async t => {
  const { dbAction, path, ids, members } = await setup(t, 'sqlite')
  const db = new DatabaseSync(path)
  try {
    db.exec("CREATE TRIGGER block_delete BEFORE DELETE ON bookmarks WHEN OLD._id = 'b' BEGIN SELECT RAISE(ABORT, 'blocked'); END")
  } finally {
    db.close()
  }
  await assert.rejects(dbAction('bookmarks', 'deleteReviewed', reviewed), /blocked/)
  assert.deepEqual(await ids(), ['a', 'b', 'keep'])
  assert.deepEqual(await members(), ['a', 'keep', 'b'])
})
