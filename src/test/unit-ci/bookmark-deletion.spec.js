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

async function setup (t, adapter) {
  const root = mkdtempSync(join(tmpdir(), 'electerm-bookmark-delete-'))
  const previous = process.env.DATA_PATH
  process.env.DATA_PATH = root
  const { dbAction, close, tables } = require('../../app/lib/' + adapter).createDb(root, 'user', {
    enc: text => 'enc:' + text,
    dec: text => text.slice(4)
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
    const stale = { ...reviewed, bookmarks: [reviewed.bookmarks[0], { id: 'b', host: 'old' }] }
    await assert.rejects(dbAction('bookmarks', 'deleteReviewed', stale), /changed/)
    assert.deepEqual(await ids(), ['a', 'b', 'keep'])
    assert.deepEqual(await members(), ['a', 'keep', 'b'])

    const deletion = dbAction('bookmarks', 'deleteReviewed', reviewed)
    const replace = dbAction('bookmarks', 'insert', { _id: 'a', host: 'replacement' })
    assert.deepEqual(await deletion, { deleted: 2 })
    await replace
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
}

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
