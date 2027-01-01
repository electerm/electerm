const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup () {
  const store = { bookmarks: [], profiles: [], addressBookmarksLocal: [], addressBookmarks: [] }
  const window = { store }
  const stubs = {
    '@electerm/manate': require('@electerm/manate'),
    'json-deep-copy': require('json-deep-copy'),
    '../common/constants/settings.ts': require('../../client/common/constants/settings.ts'),
    '../common/icon-value.ts': require('../../client/common/icon-value.ts'),
    '../common/ssh-auth-fields.ts': require('../../client/common/ssh-auth-fields.ts')
  }
  return Object.assign(store, await load('item', window, stubs))
}

test('bookmark writes upgrade SSH auth and normalize icons while retaining exact IDs', async () => {
  const store = await setup()
  store.addItems([
    { id: 3, privateKeyPath: 'test-key', icon: ' icon:ubuntu ' },
    { id: '3', type: 'local' }
  ], 'bookmarks')
  assert.equal(store.bookmarks[0].authType, 'privateKey')
  assert.equal(store.bookmarks[0].icon, 'icon:ubuntu')
  const patch = { icon: 'https://example.test/not-local' }
  store.editItem('3', patch, 'bookmarks')
  assert.equal(store.bookmarks[1].icon, '')
  assert.notEqual(patch.icon, '')
  store.adjustOrder('bookmarks', 3, '3', true)
  assert.deepEqual(store.bookmarks.map(row => row.id), ['3', 3])
  const draft = store.getSidebarList('bookmarks')
  draft[0].title = 'draft'
  assert.equal(store.bookmarks[0].title, undefined)
  store.delItem({ id: '3' }, 'bookmarks')
  assert.deepEqual(store.bookmarks.map(row => row.id), [3])
})

test('a batch deletion unlinks children from every parent without disturbing legacy groups', async () => {
  const store = await setup()
  const groups = [
    { id: 'parent', bookmarkGroupIds: [3, '3'] },
    { id: 'other', bookmarkGroupIds: [3] },
    { id: 3 }, { id: '3' }
  ]
  store.setItems('bookmarkGroups', groups)
  store.delItems(new Set([3]), 'bookmarkGroups')
  assert.equal(store.getItems('bookmarkGroups'), groups)
  assert.deepEqual(groups, [
    { id: 'parent', bookmarkGroupIds: ['3'] },
    { id: 'other', bookmarkGroupIds: [] },
    { id: '3' }
  ])
})

test('addresses stay in their own collection and profiles retain legacy names and defaults', async () => {
  const store = await setup()
  const window = { store }
  Object.assign(store,
    await load('address-bookmark', window),
    await load('profiles', window, { 'json-deep-copy': require('json-deep-copy') })
  )
  const local = { id: 1, host: '', addr: '/tmp' }
  store.addAddressBookmark(local)
  store.addAddressBookmark({ ...local, host: 'remote' })
  assert.deepEqual(Array.from(store.listAddressBookmark(), a => a.host), ['', 'remote'])
  store.delAddressBookmark({ id: local.id })
  assert.equal(store.addressBookmarksLocal.length, 0)
  assert.equal(store.addressBookmarks.length, 1)
  store.profiles = [
    { id: 3, rdp: { userName: 'guest' }, isDefault: true },
    { id: 'PROFILE0', name: 'saved', isDefault: true }
  ]
  store.fixProfiles()
  assert.equal(store.profiles[0].name, 'PROFILE1')
  assert.deepEqual(store.profiles[0].rdp, { username: 'guest' })
  store.makeSureProfileDefault('PROFILE1')
  assert.equal(store.profiles[0].isDefault, true)
  assert.equal(Object.hasOwn(store.profiles[1], 'isDefault'), false)
})
