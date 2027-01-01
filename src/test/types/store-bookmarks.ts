import type { BookmarkGroup } from '../../client/store/init-state'

const { store } = window

store.handleGetSerials() satisfies Promise<void>
store.serials[0].path.trim()
store.setBookmarks([{ id: 1, host: 'example.test' }, { id: '1', type: 'local' }])
store.addSshConfigs([{ host: 'example.test', port: '22', _id: 1 }])
store.openBookmarks([1, '1'] as const, { id: 'menu', type: 'addTabMenu' })

const groups = store.prepareBookmarkGroups([{ id: 2, title: 'Imported', bookmarkIds: null }])
groups satisfies BookmarkGroup[]
groups[0].bookmarkGroupIds.push('child')
store.setBookmarkGroups(groups)
store.addBookmarkGroup({ id: 'child', title: 'New' }) satisfies Promise<void>
store.editBookmarkGroup(2, { bookmarkIds: [1, '1'] })
store.openAllBookmarkInCategory(groups[0])
store.delBookmarkGroup({ id: 2 })
store.fixBookmarkGroups()
store.fixBookmarkGroups({ bookmarks: [{ id: 1 }], bookmarkGroups: groups })

// @ts-expect-error The picker supplies a string panel ID.
store.openBookmarks([1], { id: 1, type: 'addTabMenu' })
// @ts-expect-error Saved bookmarks need an ID, unlike an SSH preview.
store.setBookmarks([{ host: 'example.test' }])
// @ts-expect-error SSH hosts must be strings.
store.addSshConfigs([{ host: false }])
store.setItems('bookmarkGroups', [{ id: 'default', bookmarkIds: [] }])
store.setBookmarkGroups([{ id: 2, title: 'Imported', bookmarkIds: [1, '1'] }])
// @ts-expect-error Replacement rows need the bookmark list.
store.setBookmarkGroups([{ id: 2, title: 'Imported' }])
// @ts-expect-error Memberships contain IDs, not bookmark objects.
store.editBookmarkGroup(2, { bookmarkIds: [{ id: 1 }] })
// @ts-expect-error The wrapped action needs a group with an ID.
store.delBookmarkGroup({ id: false })
