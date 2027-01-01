import { observeProfile, profileRows } from '../../client/store/profile-sync.ts'
import type { Bookmark, StoredBookmarkGroup } from '../../client/store/init-state'
import type { ProfileRowsChange } from '../../client/types/profile-sync'

const { store, pre, et } = window
const profile = observeProfile(store)
profileRows(store, 'bookmarks') satisfies Bookmark[]
profileRows(store, 'bookmarkGroups') satisfies StoredBookmarkGroup[]
const change: ProfileRowsChange = {
  added: [{ id: 2 }],
  removed: [],
  updates: [[{ id: '2' }, { id: '2' }]],
  order: { before: ['2'], after: [2, '2'] }
}
profile?.commit('bookmarks', change) satisfies Promise<boolean> | undefined
profile?.commit('addressBookmarksLocal', { ...change, migrate: true })
profile?.commit('config', { patch: { fontSize: 12 }, syncProviders: ['webdav'] })
profile?.saveConfig()?.then(changed => changed satisfies boolean)
profile?.track('bookmarks', { start () {}, stop () {} })
pre.runGlobalAsync('commitProfileChange', 'bookmarks', change).then(reply => reply.changed satisfies boolean)
et.deferProfileRefresh?.('config')?.()
et.restoreProfile?.(['bookmarks'], { restoreSessionOnStart: true })

// @ts-expect-error Settings are patched separately from collection edits.
profile?.commit('config', change)
// @ts-expect-error Only local address bookmarks support the migration flag.
profile?.commit('bookmarks', { ...change, migrate: true })
// @ts-expect-error Setting changes retain the configuration's field types.
profile?.commit('config', { patch: { fontSize: 'small' } })
// @ts-expect-error Row updates require both the previous and next records.
profile?.commit('bookmarks', { ...change, updates: [[{ id: 2 }]] })
// @ts-expect-error Only persisted tables have a watcher.
profile?.track('config', { start () {}, stop () {} })
// @ts-expect-error The profile bridge must keep the collection and payload paired.
pre.runGlobalAsync('commitProfileChange', 'bookmarks', { patch: { fontSize: 12 } })
// @ts-expect-error Local window state is outside the shared profile.
pre.runGlobalAsync('readProfile', 'tabs')
// @ts-expect-error Each restored record needs an ID.
pre.runGlobalAsync('restoreProfile', { bookmarks: [{ host: 'example.test' }] }, {})
