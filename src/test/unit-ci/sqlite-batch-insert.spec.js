const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createDb } = require('../../app/lib/sqlite')

test('a failed bookmark batch rolls back replacements and additions before a retry', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'electerm-batch-'))
  const previous = process.env.DATA_PATH
  process.env.DATA_PATH = dir
  const { dbAction, close } = createDb(dir, 'user')
  t.after(() => {
    if (previous === undefined) delete process.env.DATA_PATH
    else process.env.DATA_PATH = previous
    close()
    rmSync(dir, { recursive: true, force: true })
  })
  const original = { _id: 'a', title: 'original' }
  const batch = [{ _id: 'a', title: 'edited' }, { _id: 'b', title: 'added' }]
  assert.deepEqual(await dbAction('bookmarks', 'insert', original), original)

  // Serialization fails after the first two rows have been processed.
  await assert.rejects(dbAction('bookmarks', 'insert', [
    ...batch, { _id: 'bad', port: 22n }
  ]), TypeError)
  assert.deepEqual(await dbAction('bookmarks', 'find'), [original])

  assert.deepEqual(await dbAction('bookmarks', 'insert', batch), batch)
  for (const doc of batch) {
    assert.deepEqual(await dbAction('bookmarks', 'findOne', { _id: doc._id }), doc)
  }
})
