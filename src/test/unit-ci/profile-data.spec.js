const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createProfileData, mergeFields, mergeOrder } = require('../../app/lib/profile-data')
const { enc, dec } = require('../../app/common/pass-enc')

async function commitConflict (profile, ...args) {
  return (await profile.commit(...args)).conflict
}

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
  const save = (owner, after) => commitConflict(profile, owner, 'config', { before: structuredClone(config), after })
  const first = save(1, { font: 14, theme: { fg: 'red', bg: 'black' } })
  const second = save(2, { font: 16, theme: { fg: 'white', bg: 'blue' } })
  await profile.pending()
  assert.deepEqual(await Promise.all([first, second]), [false, true])
  assert.deepEqual(config, { font: 14, theme: { fg: 'red', bg: 'blue' } })
  assert.deepEqual(notified, [['config', 1], ['config', 2]])
  await assert.rejects(profile.commit(1, 'data', {}), /Unknown profile collection/)
  assert.equal(await save(1, { ...config, font: 22 }), false)
  assert.equal(config.font, 22)
  assert.equal(profile.pending(), null)
})

test('workspace overwrites keep the winning tabs and layout together while merging an independent rename', () => {
  const base = { name: 'Shared', layout: 'c2', tabsByBatch: { 0: [], 1: [] } }
  const narrow = { ...base, layout: 'c1', tabsByBatch: { 0: [] } }
  const wide = { ...base, layout: 'c3', tabsByBatch: { ...base.tabsByBatch, 2: [{ srcId: 'extra' }] } }
  const tabs = { ...base, tabsByBatch: { 0: [], 1: [{ srcId: 'other' }] } }
  for (const [after, current] of [[wide, narrow], [narrow, wide], [tabs, narrow], [narrow, tabs]]) {
    const result = mergeFields(base, { ...after, name: 'Renamed' }, current, 'workspaces')
    assert.deepEqual(result, { conflict: true, merged: { ...current, name: 'Renamed' } })
  }
  assert.deepEqual(mergeFields(base, wide, { ...base, name: 'Renamed' }, 'workspaces'),
    { conflict: false, merged: { ...wide, name: 'Renamed' } })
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

test('sync timestamps merge independently while endpoints and credentials stay together', () => {
  const config = patch => ({ syncSetting: { autoSync: true, webdavLastSyncTime: 1, ...patch } })
  const edit = config({ autoSync: false })
  const synced = config({ webdavLastSyncTime: 2 })
  for (const [after, saved] of [[edit, synced], [synced, edit]]) {
    assert.deepEqual(mergeFields(config(), after, saved, 'config'), {
      merged: config({ autoSync: false, webdavLastSyncTime: 2 }), conflict: false
    })
  }
  const moved = config({ webdavServerUrl: 'https://other.example' })
  assert.deepEqual(mergeFields(config(), config({ webdavPassword: 'new' }), moved, 'config'), {
    merged: moved, conflict: true
  })
})

test('sync schedules and distinct providers merge without mixing a provider’s credentials', () => {
  const config = patch => ({
    syncSetting: { autoSync: true, autoSyncInterval: 5, githubGistId: 'g1', githubAccessToken: 'old', ...patch }
  })
  const moved = { githubGistId: 'g2' }
  const independent = { autoSyncInterval: 15, webdavServerUrl: 'https://sync.example' }
  for (const [after, saved] of [[moved, independent], [independent, moved]]) {
    assert.deepEqual(mergeFields(config(), config(after), config(saved), 'config'), {
      merged: config({ ...independent, ...moved }), conflict: false
    })
  }
  const stale = { ...independent, githubAccessToken: 'new' }
  assert.deepEqual(mergeFields(config(), config(stale), config(moved), 'config'), {
    merged: config({ ...independent, ...moved }), conflict: true
  })
  assert.deepEqual(mergeFields(config(), config(moved), config(stale), 'config'), {
    merged: config(stale), conflict: true
  })
})

test('a stale editor cannot bind new credentials to a different host', () => {
  const base = { host: 'original', password: 'old' }
  const saved = { ...base, host: 'other' }
  const change = { ...base, password: 'new', title: 'label' }
  assert.deepEqual(mergeFields(base, change, saved, 'bookmarks'), {
    merged: { ...saved, title: 'label' }, conflict: true
  })
})

test('connection and authentication edits conflict in either save order', () => {
  function check (name, base, left, right) {
    const a = { ...base, ...left }
    const b = { ...base, ...right }
    assert.deepEqual(mergeFields(base, a, b, name), { merged: b, conflict: true })
    assert.deepEqual(mergeFields(base, b, a, name), { merged: a, conflict: true })
  }
  const ssh = { type: 'ssh', host: 'original' }
  check('bookmarks', { ...ssh, authType: 'profiles', profile: 'one' }, { host: 'other' }, { profile: 'two' })
  check('bookmarks', ssh, { proxyCommand: 'relay %h' }, { password: 'new' })
  check('bookmarks', { ...ssh, connectionHoppings: [{ host: 'jump' }] }, { hasHopping: true }, { agentIdentity: 'key' })
  check('bookmarks', ssh, { host: 'other' }, { interactiveValues: 'answer' })
  check('profiles', { username: 'one' }, { username: 'two' }, { certificate: 'cert' })
  check('aiConfigs', { apiKeyAI: 'old' }, { authHeaderNameAI: 'x-api-key' }, { apiKeyAI: 'new' })
  for (const protocol of ['ftp', 'rdp', 'telnet', 'vnc']) {
    const user = protocol === 'ftp' ? 'user' : 'username'
    const account = { [user]: 'one', password: 'old' }
    check('profiles', { [protocol]: account },
      { [protocol]: { ...account, [user]: 'two' } },
      { [protocol]: { ...account, password: 'new' } })
  }
})

test('credentials for different protocols in one profile merge independently', () => {
  const base = { ftp: { user: 'one' }, rdp: { username: 'two' } }
  const ftp = { ...base.ftp, password: 'ftp' }
  const rdp = { ...base.rdp, password: 'rdp' }
  assert.deepEqual(mergeFields(base, { ...base, ftp }, { ...base, rdp }, 'profiles'),
    { merged: { ftp, rdp }, conflict: false })
})

for (const adapter of ['sqlite', 'nedb']) {
  function openDb (t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'et-window-data-'))
    const previous = process.env.DATA_PATH
    process.env.DATA_PATH = root
    const db = require('../../app/lib/' + adapter).createDb(root, 'test', { enc, dec })
    t.after(async () => {
      if (previous === undefined) delete process.env.DATA_PATH
      else process.env.DATA_PATH = previous
      // NeDB autoloads every table, even the ones this test never touches.
      if (adapter === 'nedb') await Promise.all(db.tables.map(name => db.dbAction(name, 'find', {})))
      db.close?.()
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
    })
    const { dbAction } = db
    const profile = createProfileData({ ...db, notify: () => {} })
    return { dbAction, profile }
  }

  test(adapter + ' imports old favorites even after a normal save on another port', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (ids, migrate) => commitConflict(profile, 1, 'addressBookmarksLocal', {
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
    const migrate = owner => commitConflict(profile, owner, 'addressBookmarksLocal', {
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

  test(adapter + ' reserves short profile IDs across drafts, saves and deletions', async t => {
    const { profile } = openDb(t)
    const windows = [{}, {}]
    const reserve = (i, ids = []) => profile.reserveProfileId(windows[i], windows, ids)
    assert.deepEqual(await Promise.all([reserve(0), reserve(1)]), ['PROFILE', 'PROFILE1'])
    await reserve(0, null)
    assert.equal(await reserve(0), 'PROFILE')
    const item = { id: 'PROFILE', name: 'Personal' }
    const save = (added, removed) => profile.commit(1, 'profiles', { added, removed, updates: [] })
    await save([item], [])
    await reserve(0, null)
    assert.equal(await reserve(1), 'PROFILE1')
    await save([], [item])
    // An editor can still hold the deleted row. Reusing its ID could
    // apply a stale edit to an unrelated profile.
    assert.equal(await reserve(0), 'PROFILE2')
  })

  test(adapter + ' treats competing default profile selections as one change', async t => {
    const { dbAction, profile } = openDb(t)
    const old = { id: 'old', isDefault: true }
    const a = { id: 'a' }
    const b = { id: 'b' }
    const commit = change => commitConflict(profile, 1, 'profiles', { added: [], removed: [], updates: [], ...change })
    await commit({ added: [old, a, b] })
    const clear = [old, { id: 'old' }]
    const select = item => commit({ updates: [clear, [item, { ...item, name: 'changed', isDefault: true }]] })
    assert.deepEqual(await Promise.all([select(b), select(a)]), [false, true])
    assert.equal(await commit({ added: [{ id: 'c', isDefault: true }], updates: [clear] }), true)
    const rows = await dbAction('profiles', 'find', {})
    assert.deepEqual(rows.filter(row => row.isDefault).map(row => row._id), ['b'])
    assert.equal(rows.find(row => row._id === 'a').name, 'changed')
    assert.ok(rows.some(row => row._id === 'c'))
  })

  function openGroups (t) {
    const { dbAction, profile } = openDb(t)
    const commit = (owner, change) => commitConflict(profile, owner, 'bookmarkGroups', { added: [], removed: [], updates: [], ...change })
    const read = id => dbAction('bookmarkGroups', 'findOne', { _id: id })
    return { commit, read }
  }

  test(adapter + ' rejects a missing or inconsistent row ID before deleting anything', async t => {
    const { dbAction, profile } = openDb(t)
    const item = { id: 'keep', name: 'original' }
    const save = (added, removed) => commitConflict(profile, 1, 'quickCommands', { added, removed, updates: [] })
    await save([item], [])
    for (const invalid of [{}, { id: '' }, { id: {} }, { id: 'a', _id: 'b' }]) {
      await assert.rejects(save([invalid], [item]), /Invalid quickCommands ID/)
      assert.deepEqual(await dbAction('quickCommands', 'find', {}), [{ _id: 'keep', name: 'original' }])
    }
  })

  test(adapter + ' preserves numeric bookmark IDs and references from older backups across edits', async t => {
    const { dbAction, profile } = openDb(t)
    const save = changes => commitConflict(profile, 1, 'bookmarks', { added: [], removed: [], updates: [], ...changes })
    const bookmark = { id: 42, title: 'legacy' }
    await save({ added: [bookmark] })
    await profile.commit(1, 'bookmarkGroups', {
      added: [{ id: 'default', bookmarkIds: [42] }], removed: [], updates: []
    })
    const [group] = await dbAction('bookmarkGroups', 'find', {})
    const [row] = await dbAction('bookmarks', 'find', {})
    assert.equal(row._id, group.bookmarkIds[0])
    const edited = { ...bookmark, title: 'changed' }
    assert.equal(await save({ updates: [[bookmark, edited]] }), false)
    assert.equal(await save({ removed: [edited] }), false)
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

  test(adapter + ' keeps a concurrently edited bookmark visible after a bulk folder deletion', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (owner, name, changes) => commitConflict(profile, owner, name, {
      added: [], removed: [], updates: [], ...changes
    })
    const home = { id: 'default', bookmarkIds: [] }
    const folder = { id: 'folder', bookmarkIds: ['a', 'b'] }
    const items = [{ id: 'a' }, { id: 'b' }]
    await save(1, 'bookmarks', { added: items })
    await save(1, 'bookmarkGroups', { added: [home, folder] })
    await save(1, 'bookmarks', { updates: [[items[0], { id: 'a', title: 'winner' }]] })
    assert.equal(await save(2, 'bookmarks', { removed: items }), true)
    await save(2, 'bookmarkGroups', { removed: [folder] })
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [{ _id: 'a', title: 'winner' }])
    assert.deepEqual(await dbAction('bookmarkGroups', 'find', {}), [{ _id: 'default', bookmarkIds: ['a'] }])
  })

  test(adapter + ' recovers a peer edit when a replacement removes the last folder', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (owner, name, changes) => commitConflict(profile, owner, name, {
      added: [], removed: [], updates: [], ...changes
    })
    const home = { id: 'default', title: 'Home', bookmarkIds: ['a', 'b'], bookmarkGroupIds: [] }
    const items = [{ id: 'a' }, { id: 'b' }]
    await save(1, 'bookmarks', { added: items })
    await save(1, 'bookmarkGroups', { added: [home], order: { before: [], after: ['default'] } })
    await save(1, 'bookmarks', { updates: [[items[0], { id: 'a', title: 'winner' }]] })
    assert.equal(await save(2, 'bookmarks', { removed: items }), true)
    await save(2, 'bookmarkGroups', { removed: [home], order: { before: ['default'], after: [] } })
    assert.deepEqual(await dbAction('bookmarks', 'find', {}), [{ _id: 'a', title: 'winner' }])
    assert.deepEqual(await dbAction('bookmarkGroups', 'find', {}), [
      { _id: 'default', title: 'Home', bookmarkIds: ['a'], bookmarkGroupIds: [] }
    ])
    const order = await dbAction('data', 'findOne', { _id: 'bookmarkGroups:order' })
    assert.deepEqual(order.value, ['default'])
  })

  test(adapter + ' retains a peer edit omitted from the imported contents of an existing folder', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (owner, name, change) => commitConflict(profile, owner, name, {
      added: [], removed: [], updates: [], ...change
    })
    const home = { id: 'default', bookmarkIds: ['a', 'b', 'c'] }
    const a = { id: 'a' }
    const c = { id: 'c' }
    await save(1, 'bookmarks', { added: [a, { id: 'b' }, c] })
    await save(1, 'bookmarkGroups', { added: [home] })
    await save(1, 'bookmarks', { updates: [[a, { ...a, title: 'winner' }]] })
    assert.equal(await save(2, 'bookmarks', { removed: [a, c] }), true)
    await save(2, 'bookmarkGroups', { updates: [[home, { ...home, bookmarkIds: ['b'] }]] })
    const saved = await dbAction('bookmarkGroups', 'findOne', { _id: home.id })
    assert.deepEqual(saved.bookmarkIds, ['b', 'a'])
  })

  test(adapter + ' files new bookmarks in default when another window deleted their destination', async t => {
    const { dbAction, profile } = openDb(t)
    const save = (owner, name, change) => commitConflict(profile, owner, name, { added: [], removed: [], updates: [], ...change })
    const home = { id: 'default', title: 'Home', bookmarkIds: ['old'] }
    const target = { id: 'deleted-group', bookmarkIds: [] }
    const other = { id: 'other', bookmarkIds: ['moved'] }
    const deleted = { id: 'deleted' }
    await save(1, 'bookmarks', { added: [{ id: 'old' }, { id: 'moved' }, deleted] })
    await save(1, 'bookmarkGroups', { added: [home, target, other] })
    await save(1, 'bookmarkGroups', { removed: [target] })
    await save(1, 'bookmarks', { removed: [deleted] })
    const add = id => save(2, 'bookmarks', { added: [{ id }] })
    const assign = id => save(2, 'bookmarkGroups', {
      updates: [[target, { ...target, bookmarkIds: [id, 'moved', 'deleted'] }]]
    })
    const read = () => dbAction('bookmarkGroups', 'findOne', { _id: 'default' })
    await add('first')
    assert.equal(await assign('first'), true)
    assert.deepEqual(await read(), { _id: 'default', title: 'Home', bookmarkIds: ['old', 'first'] })
    assert.equal(await dbAction('bookmarkGroups', 'findOne', { _id: target.id }), null)
  })

  test(adapter + ' keeps the first parent on competing moves and merges unrelated memberships', async t => {
    const { commit, read } = openGroups(t)
    const group = (id, bookmarkIds = [], bookmarkGroupIds = []) => ({ id, bookmarkIds, bookmarkGroupIds })
    const source = group('x', ['b'], ['child'])
    const first = group('y')
    const second = group('z')
    await commit(1, { added: [source, first, second, group('child'), group('other')] })
    const move = (owner, target) => commit(owner, {
      updates: [[target, group(target.id, ['b', owner + '-new'], ['child'])], [source, group('x')]]
    })
    assert.deepEqual(await Promise.all([move(1, first), move(2, second)]), [false, true])
    assert.deepEqual((await read('x')).bookmarkIds, [])
    assert.deepEqual((await read('y')).bookmarkIds, ['b', '1-new'])
    assert.deepEqual((await read('y')).bookmarkGroupIds, ['child'])
    assert.deepEqual((await read('z')).bookmarkIds, ['2-new'])
    assert.deepEqual((await read('z')).bookmarkGroupIds, [])
    assert.equal(await move(1, first), false)
    assert.equal(await commit(2, {
      added: [group('new', ['b', 'new-bookmark'], ['child', 'other'])],
      updates: [[source, group('x')]]
    }), true)
    assert.deepEqual((await read('new')).bookmarkIds, ['new-bookmark'])
    assert.deepEqual((await read('new')).bookmarkGroupIds, ['other'])
  })

  test(adapter + ' rejects opposing group moves without losing unrelated edits or changing the root level', async t => {
    const { commit, read } = openGroups(t)
    const a = { id: 'a', level: 1, bookmarkGroupIds: [] }
    const b = { id: 'b', level: 1, bookmarkGroupIds: [] }
    await commit(1, { added: [a, b, { id: 'other' }] })
    const first = commit(1, { updates: [[a, { ...a, level: 2 }], [b, { ...b, bookmarkGroupIds: ['a'] }]] })
    const second = commit(2, {
      updates: [
        [b, { ...b, level: 2, title: 'renamed' }],
        [a, { ...a, bookmarkGroupIds: ['b', 'other'] }]
      ]
    })
    assert.deepEqual(await Promise.all([first, second]), [false, true])
    assert.deepEqual(await read('a'), { _id: 'a', level: 2, bookmarkGroupIds: ['other'] })
    assert.deepEqual(await read('b'), { _id: 'b', level: 1, title: 'renamed', bookmarkGroupIds: ['a'] })
  })

  test(adapter + ' checks longer group cycles against all moves in the same save', async t => {
    const { commit, read } = openGroups(t)
    const a = { id: 'a', bookmarkGroupIds: ['c'] }
    const b = { id: 'b', bookmarkGroupIds: [] }
    const c = { id: 'c', bookmarkGroupIds: [] }
    const parent = { ...b, bookmarkGroupIds: ['a'] }
    const moved = { ...c, bookmarkGroupIds: ['b'] }
    await commit(1, { added: [a, b, c] })
    assert.equal(await commit(1, { updates: [[b, parent]] }), false)
    assert.equal(await commit(2, { updates: [[c, moved]] }), true)
    assert.deepEqual((await read('c')).bookmarkGroupIds, [])
    // Moving A out of B in the same save makes B a valid child of C.
    assert.equal(await commit(2, { updates: [[c, moved], [parent, b]] }), false)
    assert.deepEqual((await read('c')).bookmarkGroupIds, ['b'])
    assert.deepEqual((await read('b')).bookmarkGroupIds, [])
  })

  test(adapter + ' preserves a move to the root and rejects moves into a deleted group', async t => {
    const { commit, read } = openGroups(t)
    const source = { id: 'source', bookmarkIds: ['b'], bookmarkGroupIds: ['child'] }
    const child = { id: 'child', level: 2 }
    const target = { id: 'target', bookmarkIds: [], bookmarkGroupIds: [] }
    await commit(1, { added: [source, child, target] })
    const current = { ...source, bookmarkGroupIds: [] }
    assert.equal(await commit(1, { updates: [[source, current], [child, { ...child, level: 1 }]] }), false)
    assert.equal(await commit(2, {
      updates: [[source, current], [target, { ...target, bookmarkGroupIds: ['child'] }]]
    }), true)
    assert.deepEqual((await read('target')).bookmarkGroupIds, [])
    assert.equal(await commit(1, { removed: [target] }), false)
    const destination = [target, { ...target, bookmarkIds: ['b'] }]
    assert.equal(await commit(2, { updates: [[current, { ...current, bookmarkIds: [] }], destination] }), true)
    assert.deepEqual((await read('source')).bookmarkIds, ['b'])
    assert.equal(await commit(2, { removed: [current], updates: [destination] }), true)
    assert.deepEqual((await read('source')).bookmarkIds, ['b'])
  })

  test(adapter + ' rejects stale moves attaching deleted root folders to a live parent', async t => {
    const { commit, read } = openGroups(t)
    const target = { id: 'target', bookmarkGroupIds: [] }
    const gone = { id: 'gone', level: 1 }
    const other = { id: 'other' }
    await commit(1, { added: [target, gone, other] })
    await commit(1, { removed: [gone, other] })
    // An imported folder may lack a level field, leaving just its parent
    // link in the diff. A newly created sibling must still be linked.
    assert.equal(await commit(2, {
      added: [{ id: 'new', level: 2 }],
      updates: [
        [target, { ...target, bookmarkGroupIds: ['gone', 'other', 'new'] }],
        [gone, { ...gone, level: 2 }]
      ]
    }), true)
    assert.equal(await read('gone'), null)
    assert.deepEqual((await read('target')).bookmarkGroupIds, ['new'])
  })

  test(adapter + ' rejects a stale deletion after a group changed parents at the same depth', async t => {
    const { commit, read } = openGroups(t)
    const source = { id: 'a', bookmarkIds: [], bookmarkGroupIds: ['c'] }
    const target = { id: 'b', bookmarkIds: [], bookmarkGroupIds: [] }
    const child = { id: 'c', level: 2, bookmarkIds: ['item'], bookmarkGroupIds: ['nested'] }
    const detached = { ...source, bookmarkGroupIds: [] }
    const moved = { ...target, bookmarkGroupIds: ['c'] }
    const transfer = parent => ({ ...parent, bookmarkIds: ['item'], bookmarkGroupIds: ['nested'] })
    await commit(1, { added: [source, target, child, { id: 'nested' }] })
    assert.equal(await commit(1, { updates: [[source, detached], [target, moved]] }), false)
    assert.equal(await commit(2, { removed: [child], updates: [[source, transfer(source)]] }), true)
    assert.deepEqual((await read('a')).bookmarkIds, [])
    assert.deepEqual((await read('a')).bookmarkGroupIds, [])
    assert.deepEqual((await read('b')).bookmarkGroupIds, ['c'])
    assert.deepEqual((await read('c')).bookmarkIds, ['item'])
    assert.deepEqual((await read('c')).bookmarkGroupIds, ['nested'])
    assert.equal(await commit(1, { removed: [child], updates: [[moved, transfer(moved)]] }), false)
    assert.equal(await read('c'), null)
    assert.deepEqual((await read('b')).bookmarkIds, ['item'])
    assert.deepEqual((await read('b')).bookmarkGroupIds, ['nested'])
  })

  test(adapter + ' avoids transferring contents when a stale group deletion is rejected', async t => {
    const { commit, read } = openGroups(t)
    const parent = { id: 'parent', bookmarkIds: [], bookmarkGroupIds: ['child'] }
    const child = { id: 'child', bookmarkIds: ['b'] }
    await commit(1, { added: [parent, child] })
    await commit(1, { updates: [[child, { ...child, bookmarkIds: ['b', 'new'] }]] })
    assert.equal(await commit(2, {
      removed: [child],
      updates: [[parent, { ...parent, bookmarkIds: ['b'], bookmarkGroupIds: [] }]]
    }), true)
    assert.deepEqual((await read('parent')).bookmarkGroupIds, ['child'])
    assert.deepEqual((await read('parent')).bookmarkIds, [])
    assert.deepEqual((await read('child')).bookmarkIds, ['b', 'new'])
  })

  test(adapter + ' distinguishes rejected edits from partially applied changes and order-only saves', async t => {
    const { profile } = openDb(t)
    const a = { id: 'a', title: 'initial' }
    const b = { id: 'b' }
    const commit = changes => profile.commit(1, 'bookmarks', { added: [], removed: [], updates: [], ...changes })
    assert.equal((await commit({ added: [a, b], order: { before: [], after: ['a', 'b'] } })).changed, true)
    const edit = patch => commit({ updates: [[a, { ...a, ...patch }]] })
    assert.equal((await edit({ title: 'first' })).changed, true)
    assert.equal((await edit({ title: 'stale' })).changed, false)
    assert.equal((await edit({ title: 'first' })).changed, false)
    const partial = await edit({ title: 'stale', color: 'blue' })
    assert.equal(partial.conflict, true)
    assert.equal(partial.changed, true)
    const reorder = () => commit({ order: { before: ['a', 'b'], after: ['b', 'a'] } })
    assert.equal((await reorder()).changed, true)
    assert.equal((await reorder()).changed, false)
  })

  test(adapter + ' merges simultaneous edits and rejects stale deletes, updates and duplicate inserts', async t => {
    const { dbAction, profile } = openDb(t)
    const commit = change => commitConflict(profile, 1, 'bookmarks', { added: [], removed: [], updates: [], ...change })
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
