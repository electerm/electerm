const { test } = require('node:test')
const assert = require('node:assert/strict')

async function setup (t) {
  const { default: groups } = await import('../../client/store/bookmark-group.ts')
  const { default: bookmarks } = await import('../../client/store/bookmark.ts')
  const store = { ...groups, ...bookmarks, bookmarks: [], bookmarkGroups: [] }
  global.window = { store, translate: key => key }
  t.after(() => { delete global.window })
  return store
}

test('partial backups are normalized in place without moving the default category', async t => {
  const store = await setup(t)
  const legacy = { id: 1, title: 'Legacy', bookmarkIds: null }
  const groups = [legacy]
  assert.equal(store.prepareBookmarkGroups(groups), groups)
  assert.equal(groups[0], legacy)
  assert.deepEqual(legacy.bookmarkIds, [])
  assert.deepEqual(legacy.bookmarkGroupIds, [])
  groups.push({ id: '1', title: 'More' })
  store.prepareBookmarkGroups(groups)
  assert.deepEqual(groups.map(group => group.id), [1, 'default', '1'])
})

test('startup repair leaves the live tables alone between backup batches', async t => {
  const store = await setup(t)
  const prepared = store.prepareBookmarkGroups([
    { id: 'default' },
    { id: 'servers', bookmarkIds: ['x'] }
  ])
  store.bookmarks.push({ id: 'x' })
  store.fixBookmarkGroups()
  store.bookmarkGroups.push(...prepared)
  assert.deepEqual(store.bookmarkGroups.map(g => [g.id, g.bookmarkIds]), [
    ['default', []],
    ['servers', ['x']]
  ])
})

test('repair drops missing and self references and recovers orphans in profile order', async t => {
  const store = await setup(t)
  store.bookmarkGroups = ['pending']
  store.fixBookmarkGroups()
  assert.deepEqual(store.bookmarkGroups, ['pending'])

  const groups = [
    { id: 1, level: 2, bookmarkIds: [1, 'missing'], bookmarkGroupIds: [1, 'missing', '1'] },
    { id: '1', level: 2, bookmarkIds: [1] },
    { id: 'root' },
    { id: 2, level: 2 }
  ]
  const data = { bookmarks: [{ id: '1' }, { id: 1 }, { id: 3 }], bookmarkGroups: groups }
  store.fixBookmarkGroups(data)
  store.fixBookmarkGroups(data)
  assert.deepEqual(groups.map(group => group.id), [1, '1', 'root', 2, 'default'])
  assert.deepEqual(groups[0].bookmarkIds, [1])
  assert.deepEqual(groups[0].bookmarkGroupIds, ['1'])
  assert.deepEqual(groups[1].bookmarkIds, [1])
  assert.deepEqual(groups[4].bookmarkIds, ['1', 3])
  assert.deepEqual(groups[4].bookmarkGroupIds, [1, 2])
  assert.deepEqual(store.bookmarkGroups, ['pending'])
})

test('deleting a level-less group transfers its contents to the referencing parent', async t => {
  const store = await setup(t)
  const parent = { id: 'parent', bookmarkIds: [3], bookmarkGroupIds: [1, 'child'] }
  store.bookmarkGroups = [
    store.createDefaultBookmarkGroup(),
    parent,
    { id: 1, bookmarkIds: [2, 3], bookmarkGroupIds: ['child', 'other'] }
  ]
  store.currentBookmarkGroupId = 1
  const deletions = []
  store.delItems = (...args) => deletions.push(args)
  store.delBookmarkGroup({ id: 'default' })
  store.delBookmarkGroup({ id: '1' })
  store.delBookmarkGroup({ id: 1 })
  assert.deepEqual(deletions, [[[1], 'bookmarkGroups']])
  assert.deepEqual(parent.bookmarkIds, [3, 2])
  assert.deepEqual(parent.bookmarkGroupIds, [1, 'child', 'other'])
  assert.equal(store.currentBookmarkGroupId, 'parent')
})

test('OpenSSH previews cannot set saved IDs and later imports prepend to the same group', async t => {
  const store = await setup(t)
  store.addItem = (row, table) => store[table].push(row)
  store.addItems = (rows, table) => store[table].push(...rows)
  store.editItem = (id, updates, table) => Object.assign(store[table].find(row => row.id === id), updates)
  store.addSshConfigs([{ id: 1, _id: 2, host: 'first' }])
  store.addSshConfigs([{ host: 'second' }])
  const [first, second] = store.bookmarks
  assert.equal(typeof first.id, 'string')
  assert.equal(Object.hasOwn(first, '_id'), false)
  assert.equal(first.type, 'ssh')
  assert.equal(store.bookmarkGroups.length, 1)
  assert.deepEqual(store.bookmarkGroups[0].bookmarkIds, [second.id, first.id])
  assert.deepEqual(store.bookmarkGroups[0].bookmarkGroupIds, [])
})

test('serial discovery skips overlapping calls and permits a retry after failure', async t => {
  const store = await setup(t)
  const first = Promise.withResolvers()
  const failed = new Error('Unavailable')
  const calls = []
  const errors = []
  store.onError = error => errors.push(error)
  window.pre = {
    async runGlobalAsync (name) {
      calls.push(name)
      return calls.length === 1 ? first.promise : [{ path: 'COM1' }]
    }
  }
  const pending = store.handleGetSerials()
  await store.handleGetSerials()
  first.reject(failed)
  await pending
  assert.deepEqual(errors, [failed])
  assert.equal(store.loaddingSerials, false)
  await store.handleGetSerials()
  assert.deepEqual(calls, ['listSerialPorts', 'listSerialPorts'])
  assert.deepEqual(store.serials, [{ path: 'COM1' }])
})
