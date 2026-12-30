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

test('shortcut edits merge by binding, while reset and backup replace all bindings', async () => {
  const config = {}
  const profile = createProfileData({
    tables: [],
    getConfig: () => config,
    saveUserConfig: patch => Object.assign(config, patch),
    notify: () => {}
  })
  const save = (id, shortcuts) => profile.commit(id, 'config', { patch: { shortcuts } })
  await Promise.all([save(1, { find: 'F2' }), save(2, { copy: 'F3' })])
  assert.deepEqual(config.shortcuts, { find: 'F2', copy: 'F3' })
  await profile.commit(1, 'config', { replace: { shortcuts: { find: 'F4' } } })
  assert.deepEqual(config.shortcuts, { find: 'F4' })
  await save(2, {})
  assert.deepEqual(config.shortcuts, {})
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

  test(adapter + ' additive profile imports skip live IDs before allocation and default selection', async t => {
    const { dbAction, profile } = openDb(t)
    const current = [{ id: 'work', name: 'peer' }, { id: 'PROFILE', name: 'peer-generated' }]
    await profile.commit(1, 'profiles', { added: [...current, { id: 'home', isDefault: true }] })
    const result = await profile.commit(2, 'profiles', {
      skipExisting: true,
      added: current.map(({ id }) => ({ id, name: 'from file', isDefault: true }))
    })
    assert.deepEqual(result, { changed: false, refresh: true })
    const rows = await dbAction('profiles', 'find', {})
    assert.equal(rows.length, 3)
    assert.equal(rows.find(row => row._id === 'home').isDefault, true)
    for (const item of current) assert.equal(rows.find(row => row._id === item.id).name, item.name)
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

  test(adapter + ' keeps the Remote room with the endpoint and password from the same window', async t => {
    const { dbAction, profile } = openDb(t)
    const original = { id: 'remote', type: 'electerm-remote', host: 'a.example', port: 443, remoteRoom: 'a'.repeat(64), password: 'first' }
    await profile.commit(1, 'bookmarks', { added: [original] })
    const edit = (owner, patch) => profile.commit(owner, 'bookmarks', { updates: [[original, { ...original, ...patch }]] })
    const read = () => dbAction('bookmarks', 'findOne', { _id: original.id })
    await edit(1, { host: 'b.example', remoteRoom: 'b'.repeat(64), title: 'Updated' })
    await edit(2, { password: 'second' })
    assert.deepEqual(await read(), {
      _id: 'remote', type: original.type, host: original.host, port: 443, remoteRoom: original.remoteRoom, password: 'second', title: 'Updated'
    })
    await edit(1, { host: '127.0.0.1', port: 7443, remoteRoom: '' })
    await edit(2, { remoteRoom: 'c'.repeat(64) })
    assert.deepEqual(await read(), {
      _id: 'remote', type: original.type, host: original.host, port: 443, remoteRoom: 'c'.repeat(64), password: 'first', title: 'Updated'
    })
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

  test(adapter + ' a non-overwriting import respects items first saved by a peer', async t => {
    const { dbAction, profile } = openDb(t)
    for (const name of ['bookmarks', 'quickCommands', 'triggers']) {
      const add = (title, overwrite) => profile.commit(title, name, { added: [{ id: 'shared', title }], overwrite })
      const read = () => dbAction(name, 'findOne', { _id: 'shared' })
      await add('original')
      assert.deepEqual(await add('ignored'), { changed: false, refresh: true })
      assert.equal((await read()).title, 'original')
      await add('updated', true)
      assert.equal((await read()).title, 'updated')
    }
  })

  test(adapter + ' two valid SSH and SFTP selections cannot disable both panes', async t => {
    const { dbAction, profile } = openDb(t)
    for (const [first, last] of [['enableSsh', 'enableSftp'], ['enableSftp', 'enableSsh']]) {
      const item = { id: first, type: 'ssh', host: 'original', enableSsh: true, enableSftp: true }
      await profile.commit(1, 'bookmarks', { added: [item] })
      await profile.commit(1, 'bookmarks', { updates: [[item, { ...item, [first]: false, host: 'changed' }]] })
      await profile.commit(2, 'bookmarks', { updates: [[item, { ...item, [last]: false }]] })
      const row = await dbAction('bookmarks', 'findOne', { _id: first })
      assert.deepEqual([row[first], row[last], row.host], [true, false, 'changed'])
    }
  })

  test(adapter + ' a watcher toggle keeps peer edits, additions and deletions', async t => {
    const { dbAction, profile } = openDb(t)
    const cpu = { id: 'cpu', command: 'one', enabled: true }
    const disk = { id: 'disk', command: 'df', enabled: false }
    const added = { id: 'memory', command: 'free' }
    const item = { id: 'server', watchers: [cpu, disk] }
    await profile.commit(1, 'bookmarks', { added: [item] })
    const save = (id, watchers) => profile.commit(id, 'bookmarks', { updates: [[item, { ...item, watchers }]] })
    await save(1, [{ ...cpu, command: 'two' }, added])
    assert.equal((await save(2, [{ ...cpu, enabled: false }, disk])).refresh, true)
    const row = await dbAction('bookmarks', 'findOne', { _id: item.id })
    assert.deepEqual(row.watchers, [{ ...cpu, command: 'two', enabled: false }, added])
  })

  test(adapter + ' adding or deleting items preserves a peer reorder until another explicit reorder', async t => {
    const { dbAction, profile } = openDb(t)
    const before = ['a', 'b', 'c']
    const home = { id: 'default', bookmarkIds: before }
    await profile.commit(1, 'bookmarkGroups', { added: [home] })
    const save = async (owner, ids) => {
      await profile.commit(owner, 'bookmarkGroups', { updates: [[home, { ...home, bookmarkIds: ids }]] })
      return (await dbAction('bookmarkGroups', 'findOne', { _id: home.id })).bookmarkIds
    }
    await save(1, ['b', 'a', 'c'])
    assert.deepEqual(await save(2, ['new', ...before]), ['new', 'b', 'a', 'c'])
    assert.deepEqual(await save(3, ['a', 'b']), ['new', 'b', 'a'])
    assert.deepEqual(await save(4, ['b', 'a', 'c']), ['b', 'a', 'new'])
  })

  test(adapter + ' a restore queues every table and preference before a peer can read', async t => {
    const { dbAction } = openDb(t)
    const config = {}
    let firstRead
    const profile = createProfileData({
      dbAction,
      tables: ['bookmarks', 'bookmarkGroups'],
      getConfig: () => config,
      saveUserConfig: patch => Object.assign(config, patch),
      notify () {
        firstRead ||= profile.enqueue(async () => {
          const folder = await dbAction('bookmarkGroups', 'findOne', { _id: 'default' })
          return [folder?.bookmarkIds, config.fontSize]
        })
      }
    })
    await profile.restore(1, {
      bookmarks: [{ id: 'new' }],
      bookmarkGroups: [{ id: 'default', bookmarkIds: ['new'] }]
    }, { fontSize: 18 })
    assert.deepEqual(await firstRead, [['new'], 18])
    await assert.rejects(profile.restore(1, { bookmarks: [], bookmarkGroups: [{}] }, {}))
    assert.ok(await dbAction('bookmarks', 'findOne', { _id: 'new' }))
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

  test(adapter + ' deleting a stale folder transfers its live contents to its parent', async t => {
    const { dbAction, profile } = openDb(t)
    const parent = { id: 'parent', bookmarkGroupIds: ['folder'], bookmarkIds: [] }
    const folder = { id: 'folder', bookmarkIds: ['moved'], bookmarkGroupIds: [] }
    const home = { id: 'default', bookmarkIds: [] }
    const save = changes => profile.commit(1, 'bookmarkGroups', changes)
    await save({ added: [home, parent, folder] })
    await save({
      added: [{ id: 'child' }],
      updates: [
        [folder, { ...folder, bookmarkIds: ['new'], bookmarkGroupIds: ['child'] }],
        [home, { ...home, bookmarkIds: ['moved'] }]
      ]
    })
    const result = await profile.commit(2, 'bookmarkGroups', {
      removed: [folder],
      updates: [[parent, { ...parent, bookmarkGroupIds: [], bookmarkIds: ['moved'] }]]
    })
    assert.equal(result.refresh, true)
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.equal(await read('folder'), null)
    assert.deepEqual((await read('parent')).bookmarkIds, ['new'])
    assert.deepEqual((await read('parent')).bookmarkGroupIds, ['child'])
    assert.deepEqual((await read('default')).bookmarkIds, ['moved'])
  })

  test(adapter + ' the last move wins even when the source has already changed', async t => {
    const { dbAction, profile } = openDb(t)
    const source = { id: 'default', bookmarkIds: [42], bookmarkGroupIds: ['child'] }
    const a = { id: 'a', bookmarkIds: ['42'], bookmarkGroupIds: [] }
    const b = { id: 'b', bookmarkIds: [], bookmarkGroupIds: [] }
    await profile.commit(1, 'bookmarkGroups', { added: [source, a, b, { id: 'child' }] })
    const move = to => profile.commit(to.id, 'bookmarkGroups', {
      updates: [
        [source, { ...source, bookmarkIds: [], bookmarkGroupIds: [] }],
        [to, { ...to, bookmarkIds: [...to.bookmarkIds, 42], bookmarkGroupIds: ['child'] }]
      ]
    })
    await move(a)
    assert.equal((await move(b)).refresh, true)
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.deepEqual((await read('a')).bookmarkIds, ['42'])
    assert.deepEqual((await read('a')).bookmarkGroupIds, [])
    assert.deepEqual((await read('b')).bookmarkIds, [42])
    assert.deepEqual((await read('b')).bookmarkGroupIds, ['child'])
  })

  test(adapter + ' deleting a moved folder keeps old and new members together under its live parent', async t => {
    const { dbAction, profile } = openDb(t)
    const a = { id: 'a', bookmarkGroupIds: ['folder'], bookmarkIds: [] }
    const b = { id: 'b', bookmarkGroupIds: [], bookmarkIds: [] }
    const folder = { id: 'folder', bookmarkIds: ['one'] }
    await profile.commit(1, 'bookmarkGroups', { added: [a, b, folder, { id: 'default' }] })
    await profile.commit(1, 'bookmarkGroups', {
      updates: [
        [a, { ...a, bookmarkGroupIds: [] }],
        [b, { ...b, bookmarkGroupIds: ['folder'] }],
        [folder, { ...folder, bookmarkIds: ['one', 'two'] }]
      ]
    })
    await profile.commit(2, 'bookmarkGroups', {
      removed: [folder],
      updates: [[a, { ...a, bookmarkGroupIds: [], bookmarkIds: ['one'] }]]
    })
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.deepEqual((await read('a')).bookmarkIds, [])
    assert.deepEqual((await read('b')).bookmarkIds, ['one', 'two'])
    assert.deepEqual((await read('b')).bookmarkGroupIds, [])
  })

  test(adapter + ' moving a folder without a saved level to the root wins over a peer move', async t => {
    const { dbAction, profile } = openDb(t)
    const a = { id: 'a', bookmarkGroupIds: ['folder'] }
    const b = { id: 'b', bookmarkGroupIds: [] }
    const folder = { id: 'folder' }
    await profile.commit(1, 'bookmarkGroups', { added: [a, b, folder] })
    const detach = [a, { ...a, bookmarkGroupIds: [] }]
    await profile.commit(1, 'bookmarkGroups', {
      updates: [detach, [b, { ...b, bookmarkGroupIds: ['folder'] }], [folder, { ...folder, level: 2 }]]
    })
    // Move To removes level for a root, which is already absent in the
    // second editor. Only the former parent's membership changed there.
    const result = await profile.commit(2, 'bookmarkGroups', { updates: [detach] })
    assert.deepEqual(result, { changed: true, refresh: true })
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.deepEqual((await read('a')).bookmarkGroupIds, [])
    assert.deepEqual((await read('b')).bookmarkGroupIds, [])
    assert.notEqual((await read('folder')).level, 2)
  })

  test(adapter + ' opposite moves cannot put both folders inside each other', async t => {
    const { dbAction, profile } = openDb(t)
    const a = { id: 'a', level: 1, bookmarkGroupIds: [] }
    const b = { id: 'b', level: 1, bookmarkGroupIds: [] }
    await profile.commit(1, 'bookmarkGroups', { added: [a, b] })
    const move = (child, parent) => profile.commit(child.id, 'bookmarkGroups', {
      updates: [
        [child, { ...child, level: 2 }],
        [parent, { ...parent, bookmarkGroupIds: [child.id] }]
      ]
    })
    await move(a, b)
    assert.deepEqual(await move(b, a), { changed: false, refresh: true })
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.deepEqual(await read('a'), { _id: 'a', level: 2, bookmarkGroupIds: [] })
    assert.deepEqual(await read('b'), { _id: 'b', level: 1, bookmarkGroupIds: ['a'] })
  })

  test(adapter + ' simultaneous first SSH imports keep both sets of bookmarks visible', async t => {
    const { dbAction, profile } = openDb(t)
    const add = id => profile.commit(id, 'bookmarkGroups', {
      added: [{ id: 'sshConfig', title: id, bookmarkIds: [id] }]
    })
    await Promise.all([add('one'), add('two')])
    const group = await dbAction('bookmarkGroups', 'findOne', { _id: 'sshConfig' })
    assert.equal(group.title, 'one')
    assert.deepEqual(group.bookmarkIds.sort(), ['one', 'two'])
  })

  test(adapter + ' sync download can reassign children when removing a folder', async t => {
    const { dbAction, profile } = openDb(t)
    const folder = { id: 'old', bookmarkIds: ['one'] }
    const target = { id: 'new', bookmarkIds: [] }
    await profile.commit(1, 'bookmarkGroups', { added: [folder, target, { id: 'default', bookmarkIds: [] }] })
    await profile.commit(2, 'bookmarkGroups', {
      overwrite: true,
      removed: [folder],
      updates: [[target, { ...target, bookmarkIds: ['one'] }]]
    })
    const read = _id => dbAction('bookmarkGroups', 'findOne', { _id })
    assert.deepEqual((await read('new')).bookmarkIds, ['one'])
    assert.deepEqual((await read('default')).bookmarkIds, [])
  })
}
