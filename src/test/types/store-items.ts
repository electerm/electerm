import { uiThemes } from '../../client/common/setting-options.ts'
import type { AddressBookmark, Bookmark } from '../../client/store/init-state'
import type { Profile } from '../../client/models/profile'

const { store } = window
const address = { id: 'local', host: '', addr: '/tmp' }
store.addAddressBookmark(address)
store.delAddressBookmark(address)
store.delAddressBookmark({ id: 'old' })
// @ts-expect-error An address selector needs an ID.
store.delAddressBookmark({ host: 'example.test' })
store.listAddressBookmark() satisfies AddressBookmark[]
store.getItems('bookmarks') satisfies Bookmark[]
store.getItems('profiles') satisfies Profile[]
store.getItems('setting')[0].title.trim()
store.getSidebarList('terminalThemes')[0].themeConfig?.background?.trim()
uiThemes(store)[0].name.trim()
store.setItems('profiles', [{ id: 1, rdp: { username: 'u' } }])
store.editItem(1, { isDefault: true }, 'profiles')
store.delItems(new Set([1, '1']), 'bookmarkGroups')
store.adjustOrder('addressBookmarksLocal', 1, '1', true)
store.makeSureProfileDefault(1)
store.applyProfileToTabs({ host: 'example.test' }).username?.trim()
store.addItems([{ id: 1 }, { id: '1' }], 'bookmarks')
// @ts-expect-error The virtual settings table is read-only.
store.setItems('setting', [])
// @ts-expect-error Bulk writes require saved rows.
store.addItems([{ host: 'example.test' }], 'bookmarks')
// @ts-expect-error Profile defaults are boolean flags.
store.editItem(1, { isDefault: 1 }, 'profiles')
// @ts-expect-error Use a filesystem path for an address.
store.addAddressBookmark({ ...address, addr: 1 })
// @ts-expect-error Switching tables must not erase each row's type.
store.setItems('terminalThemes', store.getItems('bookmarks'))
// @ts-expect-error Table selection must not depend on arbitrary store property names.
store.delItems([1], 'tabs')
// @ts-expect-error Deleted IDs must retain the original primitive type.
store.delItems([{ id: 1 }], 'bookmarkGroups')
