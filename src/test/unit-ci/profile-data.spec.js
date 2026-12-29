const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createProfileData, mergeFields, mergeOrder } = require('../../app/lib/profile-data')
const { enc, dec } = require('../../app/common/pass-enc')

test('config saves merge edits from the same snapshot and keep the first conflicting value', async () => {
  const config = { font: 12, theme: { fg: 'white', bg: 'black' } }
  const notified = []
  const profile = createProfileData({
    tables: [],
    getConfig: () => config,
    saveUserConfig: async patch => {
      await new Promise(resolve => setImmediate(resolve))
      Object.assign(config, patch)
    },
    notify: (...args) => notified.push(args)
  })
  const save = (owner, after) => profile.commit(owner, 'config', { before: structuredClone(config), after })
  const first = save(1, { font: 14, theme: { fg: 'red', bg: 'black' } })
  const second = save(2, { font: 16, theme: { fg: 'white', bg: 'blue' } })
  await profile.pending()
  assert.deepEqual(await Promise.all([first, second]), [false, true])
  assert.deepEqual(config, { font: 14, theme: { fg: 'red', bg: 'blue' } })
  assert.deepEqual(notified, [['config', 1], ['config', null]])
  await assert.rejects(profile.commit(1, 'data', {}), /Unknown profile collection/)
  assert.equal(await save(1, { ...config, font: 22 }), false)
  assert.equal(config.font, 22)
  assert.equal(profile.pending(), null)
})

test('order merges preserve unrelated inserts and deletions, including group membership', () => {
  assert.deepEqual(mergeOrder(['a', 'b'], ['b', 'a', 'd'], ['b', 'c']).value, ['b', 'c', 'd'])
  assert.deepEqual(mergeOrder(['a', 'b'], ['a', 'c', 'd', 'b'], ['x', 'a', 'b']).value, ['x', 'a', 'c', 'd', 'b'])
  assert.deepEqual(mergeOrder(['a', 'b', 'c'], ['b', 'a', 'c'], ['a', 'c', 'b']),
    { value: ['a', 'c', 'b'], conflict: true })
  const group = (...bookmarkIds) => ({ bookmarkIds })
  assert.deepEqual(mergeFields(group('a'), group('b', 'a'), group('c', 'a'), 'bookmarkGroups'),
    { merged: group('c', 'b', 'a'), conflict: false })
})

test('a stale editor cannot bind new credentials to a different host', () => {
  const base = { host: 'original', password: 'old' }
  const saved = { ...base, host: 'other' }
  const change = { ...base, password: 'new', title: 'label' }
  assert.deepEqual(mergeFields(base, change, saved, 'bookmarks'), {
    merged: { ...saved, title: 'label' }, conflict: true
  })
})

for (const adapter of ['sqlite', 'nedb']) {
  test(adapter + ' merges simultaneous edits and rejects stale deletes, updates and duplicate inserts', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'et-window-data-'))
    const previous = process.env.DATA_PATH
    process.env.DATA_PATH = root
    const db = require('../../app/lib/' + adapter).createDb(root, 'test', { enc, dec })
    t.after(() => {
      if (previous === undefined) delete process.env.DATA_PATH
      else process.env.DATA_PATH = previous
      db.close?.()
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
    })
    const { dbAction } = db
    const profile = createProfileData({ ...db, notify: () => {} })
    const commit = change => profile.commit(1, 'bookmarks', { added: [], removed: [], updates: [], ...change })
    const original = { id: 'a', title: 'before', password: 'old' }
    await dbAction('bookmarks', 'insert', { _id: 'a', title: 'before', password: enc('old'), passwordEncrypted: true })
    const edit = patch => commit({ updates: [[original, { ...original, ...patch }]] })
    const read = () => dbAction('bookmarks', 'findOne', { _id: 'a' })
    const ids = async () => (await dbAction('data', 'findOne', { _id: 'bookmarks:order' })).value
    assert.deepEqual(await Promise.all([edit({ title: 'new' }), edit({ color: 'blue' }), edit({ title: 'lost' })]), [false, false, true])
    const saved = { title: 'new', password: 'old', color: 'blue' }
    assert.deepEqual(await read(), { ...saved, _id: 'a' })
    assert.equal(await commit({ removed: [original], order: { before: ['a'], after: [] } }), true)
    assert.deepEqual(await ids(), ['a'])
    const add = id => commit({ added: [{ id }], order: { before: ['a'], after: ['a', id] } })
    assert.deepEqual(await Promise.all([add('b'), add('c'), add('a')]), [false, false, true])
    assert.deepEqual(await ids(), ['a', 'b', 'c'])
    assert.equal(await commit({ removed: [{ ...saved, id: 'a' }], order: { before: ['a'], after: [] } }), false)
    assert.deepEqual(await ids(), ['b', 'c'])
    assert.equal(await edit({ title: 'late edit' }), true)
    assert.equal(await read(), null)
  })
}
