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

  function openGroups (t) {
    const { dbAction, profile } = openDb(t)
    const commit = (owner, change) => profile.commit(owner, 'bookmarkGroups', { added: [], removed: [], updates: [], ...change })
    const read = id => dbAction('bookmarkGroups', 'findOne', { _id: id })
    return { commit, read }
  }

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

  test(adapter + ' merges simultaneous edits and rejects stale deletes, updates and duplicate inserts', async t => {
    const { dbAction, profile } = openDb(t)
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
