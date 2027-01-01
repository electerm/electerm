import type { dbNamesForSync } from '../../client/common/db-names'

const { store } = window
store.getSyncToken(store.syncType) satisfies string | undefined
store.getSyncPassword('webdav')?.trim()
store.getSyncGistId('custom')?.trim()
store.getSyncProxy('gitee')?.trim()
store.handleClearSyncSetting() satisfies Promise<void>
store.handleAutoSync(false)
store.onChangeEncrypt(true)
// @ts-expect-error Only configured provider types have token fields.
store.getSyncToken('other')
// @ts-expect-error A token can be absent until the account is configured.
store.getSyncToken('github').trim()
// @ts-expect-error Auto sync uses a boolean toggle.
store.handleAutoSync('off')

store.toggleDataSyncSelected('bookmarks')
store.toggleDataSyncSelected('settings')
// @ts-expect-error Bookmark groups are selected together with bookmarks.
store.toggleDataSyncSelected('bookmarkGroups')
store.getDataSyncNames().names satisfies typeof dbNamesForSync
store.getDataSyncNames(true).syncConfig satisfies boolean
store.getSyncConfig().fontSize?.toFixed()
// @ts-expect-error Sync credentials are outside the preference allowlist.
store.getSyncConfig().syncSetting?.githubAccessToken?.trim()
