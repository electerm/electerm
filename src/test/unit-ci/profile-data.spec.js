const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createProfileData } = require('../../app/lib/profile-data')
const { enc, dec } = require('../../app/common/pass-enc')

test('settings patches run in order, keeping unrelated preferences and the last value', async () => {
  const config = { font: 12, syncSetting: { autoSync: true } }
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
  const first = profile.commit(1, 'config', { patch: { font: 14, scrollback: 800 } })
  const second = profile.commit(2, 'config', { patch: { font: 16, syncSetting: { webdavLastSyncTime: 42 } } })
  await profile.pending()
  await Promise.all([first, second])
  assert.deepEqual(config, { font: 16, scrollback: 800, syncSetting: { autoSync: true, webdavLastSyncTime: 42 } })
  assert.deepEqual(notified, [['config', 1], ['config', 2]])
  await assert.rejects(profile.commit(1, 'data', {}), /Unknown profile collection/)
  await profile.commit(1, 'config', { replace: { font: 12, syncSetting: { autoSync: false } } })
  assert.deepEqual(config, { font: 12, scrollback: 800, syncSetting: { autoSync: false } })
  assert.equal(profile.pending(), null)
})

for (const adapter of ['sqlite', 'nedb']) {
  function openDb (t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'et-window-data-'))
    const previous = process.env.DATA_PATH
    process.env.DATA_PATH = root
    const open = () => require('../../app/lib/' + adapter).createDb(root, 'test', { enc, dec })
    let db = open()
    const drain = async () => {
      // NeDB autoloads every table, even the ones this test never touches.
      if (adapter === 'nedb') await Promise.all(db.tables.map(name => db.dbAction(name, 'find', {})))
      db.close?.()
    }
    t.after(async () => {
      if (previous === undefined) delete process.env.DATA_PATH
      else process.env.DATA_PATH = previous
      await drain()
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
    })
    const { dbAction } = db
    const profile = createProfileData({ ...db, notify: () => {} })
    return {
      dbAction,
      profile,
      async reopen () {
        await drain()
        db = open()
        return db.dbAction
      }
    }
  }

  test(adapter + ' imports old favorites even after a normal save on another port', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (ids, migrate) => profile.commit(1, 'addressBookmarksLocal', {
      migrate,
      added: ids.map(id => ({ id, host: '', addr: '/' + id })),
      removed: [],
      updates: [],
      order: { before: [], after: ids }
    })
    await save(['new'], false)
    await save(['old'], true)
    await save(['old', 'other'], true)
    const rows = await dbAction('addressBookmarksLocal', 'find', {})
    assert.deepEqual(rows.map(row => row._id).sort(), ['new', 'old', 'other'])
    const order = await dbAction('data', 'findOne', { _id: 'addressBookmarksLocal:order' })
    assert.deepEqual(order.value, ['new', 'old', 'other'])
  })

  test(adapter + ' ignores a delayed local favorites migration after deletion', async t => {
    const { dbAction, profile } = openDb(t)
    const favorite = { id: 'folder', host: '', addr: '/home' }
    const migrate = owner => profile.commit(owner, 'addressBookmarksLocal', {
      migrate: true, added: [favorite], removed: [], updates: [], order: { before: [], after: ['folder'] }
    })
    await migrate(1)
    assert.equal((await dbAction('addressBookmarksLocal', 'find', {})).length, 1)
    await profile.commit(1, 'addressBookmarksLocal', {
      added: [], removed: [favorite], updates: [], order: { before: ['folder'], after: [] }
    })
    await migrate(2)
    assert.deepEqual(await dbAction('addressBookmarksLocal', 'find', {}), [])
  })

  test(adapter + ' applies the last default profile selection', async t => {
    const { dbAction, profile } = openDb(t)
    const a = { id: 'a' }
    const b = { id: 'b' }
    await profile.commit(1, 'profiles', { added: [a, b] })
    const select = item => ({ updates: [[item, { ...item, isDefault: true }]] })
    await Promise.all([profile.commit(1, 'profiles', select(a)), profile.commit(2, 'profiles', select(b))])
    const rows = await dbAction('profiles', 'find', {})
    assert.deepEqual(rows.filter(row => row.isDefault).map(row => row._id), ['b'])
  })

  test(adapter + ' keeps profiles created before either window sees the other save', async t => {
    const { dbAction, profile } = openDb(t)
    const create = name => profile.commit(name, 'profiles', {
      added: [{ id: 'PROFILE', name, isDefault: true }],
      order: { before: [], after: ['PROFILE'] }
    })
    const order = async () => (await dbAction('data', 'findOne', { _id: 'profiles:order' })).value
    const rows = () => dbAction('profiles', 'find', {})
    const [first, second] = await Promise.all([create('Personal'), create('Work')])
    assert.deepEqual(first, { changed: true, refresh: false })
    assert.deepEqual(second, { changed: true, refresh: true })
    assert.deepEqual(await order(), ['PROFILE', 'PROFILE1'])
    assert.deepEqual((await rows()).sort((a, b) => a._id.localeCompare(b._id)), [
      { _id: 'PROFILE', name: 'Personal' },
      { _id: 'PROFILE1', name: 'Work', isDefault: true }
    ])

    await profile.commit(1, 'profiles', { replace: [{ id: 'PROFILE', name: 'Restored' }] })
    assert.deepEqual(await rows(), [{ _id: 'PROFILE', name: 'Restored' }])
    assert.deepEqual(await order(), ['PROFILE'])
  })

  test(adapter + ' rejects a missing or inconsistent row ID before deleting anything', async t => {
    const { dbAction, profile } = openDb(t)
    const item = { id: 'keep', name: 'original' }
    const save = (added, removed) => profile.commit(1, 'quickCommands', { added, removed, updates: [] })
    await save([item], [])
    for (const invalid of [{}, { id: '' }, { id: {} }, { id: 'a', _id: 'b' }]) {
      await assert.rejects(save([invalid], [item]), /Invalid quickCommands ID/)
      assert.deepEqual(await dbAction('quickCommands', 'find', {}), [{ _id: 'keep', name: 'original' }])
    }
  })

  test(adapter + ' preserves numeric bookmark IDs and references from older backups across edits', async t => {
    const { dbAction, profile } = openDb(t)
    const save = changes => profile.commit(1, 'bookmarks', { added: [], removed: [], updates: [], ...changes })
    const bookmark = { id: 42, title: 'legacy' }
    await save({ added: [bookmark] })
    await profile.commit(1, 'bookmarkGroups', {
      added: [{ id: 'default', bookmarkIds: [42] }], removed: [], updates: []
    })
    const [group] = await dbAction('bookmarkGroups', 'find', {})
    const [row] = await dbAction('bookmarks', 'find', {})
    assert.equal(row._id, group.bookmarkIds[0])
    const edited = { ...bookmark, title: 'changed' }
    await save({ updates: [[bookmark, edited]] })
    assert.equal((await dbAction('bookmarks', 'findOne', { _id: 42 })).title, 'changed')
    await save({ removed: [edited] })
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [])
  })

  test(adapter + ' keeps numeric and numeric-looking string IDs independent in a batch', async t => {
    const { dbAction } = openDb(t)
    const numeric = { _id: 42, title: 'number' }
    const text = { _id: '42.0', title: 'text' }
    const read = _id => dbAction('bookmarks', 'findOne', { _id })
    await dbAction('bookmarks', 'insert', [numeric, text])
    assert.deepEqual(await read(42), numeric)
    assert.deepEqual(await read('42.0'), text)

    await dbAction('bookmarks', 'update', { _id: 42 }, { title: 'edited' })
    await dbAction('bookmarks', 'update', { _id: '42.0' }, { title: 'renamed' })
    assert.deepEqual(await read(42), { _id: 42, title: 'edited' })
    await dbAction('bookmarks', 'remove', { _id: 42 }, {})
    assert.equal(await read(42), null)
    assert.deepEqual(await read('42.0'), { _id: '42.0', title: 'renamed' })

    await dbAction('bookmarks', 'update', { _id: 42 }, numeric, { upsert: true })
    await dbAction('bookmarks', 'remove', { _id: '42.0' }, {})
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [numeric])
  })

  test(adapter + ' keeps numeric and matching text IDs distinct after a restart and deletion', async t => {
    const { dbAction, reopen } = openDb(t)
    const numeric = { _id: 42, title: 'number' }
    const text = { _id: '42', title: 'text' }
    await dbAction('bookmarks', 'insert', [numeric, text])
    const restarted = await reopen()
    assert.deepEqual(await restarted('bookmarks', 'findOne', { _id: 42 }), numeric)
    assert.deepEqual(await restarted('bookmarks', 'findOne', { _id: '42' }), text)
    await restarted('bookmarks', 'remove', { _id: 42 }, {})
    const afterDelete = await reopen()
    assert.deepEqual(await afterDelete('bookmarks', 'find', {}), [text])
  })

  test(adapter + ' applies edits in order, preserves unrelated fields and never upserts a deleted row', async t => {
    const { dbAction, profile } = openDb(t)
    const original = { id: 'a', title: 'original', password: 'old' }
    await dbAction('bookmarks', 'insert', { _id: 'a', title: 'original', password: enc('old'), passwordEncrypted: true })
    const edit = (owner, patch) => profile.commit(owner, 'bookmarks', { updates: [[original, { ...original, ...patch }]] })
    const read = () => dbAction('bookmarks', 'findOne', { _id: 'a' })
    await Promise.all([edit(1, { title: 'first', color: 'blue' }), edit(2, { title: 'last' })])
    assert.deepEqual(await read(), { _id: 'a', title: 'last', password: 'old', color: 'blue' })
    assert.equal((await edit(2, { title: 'last' })).changed, false)
    await profile.commit(1, 'bookmarks', { removed: [original] })
    assert.deepEqual(await edit(2, { title: 'late' }), { changed: false, refresh: true })
    assert.equal(await read(), null)
  })

  test(adapter + ' keeps independent additions but replaces the collection on a full import', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (owner, id) => profile.commit(owner, 'bookmarks', {
      added: [{ id }], order: { before: [], after: [id] }
    })
    const order = async () => (await dbAction('data', 'findOne', { _id: 'bookmarks:order' })).value
    await Promise.all([save(1, 'a'), save(2, 'b')])
    assert.deepEqual((await order()).sort(), ['a', 'b'])
    await profile.commit(1, 'bookmarks', { replace: [{ id: 'a', title: 'backup' }] })
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [{ _id: 'a', title: 'backup' }])
    assert.deepEqual(await order(), ['a'])
    await profile.commit(2, 'bookmarks', { replace: [] })
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [])
    assert.deepEqual(await order(), [])
  })

  test(adapter + ' keeps bookmarks added independently to the same folder', async t => {
    const { dbAction, profile } = openDb(t)
    const group = { id: 'default', bookmarkIds: [] }
    await profile.commit(1, 'bookmarkGroups', { added: [group] })
    const add = id => profile.commit(id, 'bookmarkGroups', {
      updates: [[group, { ...group, bookmarkIds: [id] }]]
    })
    await Promise.all([add('a'), add('b')])
    const saved = await dbAction('bookmarkGroups', 'findOne', { _id: 'default' })
    assert.deepEqual(saved.bookmarkIds.sort(), ['a', 'b'])
  })
}
