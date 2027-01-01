import defaults from '../../client/common/default-setting.ts'

const { store } = window
const pending = store.prepareConfigPatch({ theme: 1, hotkey: '', fontSize: 14 })
pending.isCurrent('hotkey') satisfies boolean
store.cancelPendingConfigChanges(defaults)
const committed = pending.commit()
committed.fontSize?.toFixed()
// @ts-expect-error A newer write may supersede any field before commit.
committed.fontSize.toFixed()
// @ts-expect-error Pending edits use the same types as immediate writes.
store.prepareConfigPatch({ fontSize: '14' })
// @ts-expect-error Check a setting by its key.
pending.isCurrent('unknownSetting')

store.loadFontList() satisfies Promise<string[]>
store.setSftpSortSetting({ remote: { direction: 'asc', prop: 'name' } })
// @ts-expect-error Replacing one side still requires the sort property.
store.setSftpSortSetting({ local: { direction: 'desc' } })
store.openBookmarkEdit(store.bookmarks[0])
store.onSelectBookmark(1, 0, false) satisfies string | undefined
store.onSelectHistory({ host: 'server', connectionHoppings: [{ host: 'jump' }] })
// @ts-expect-error A layout batch is numeric.
store.onSelectBookmark('a', '1')
// @ts-expect-error The history item must supply a tab with valid connection fields.
store.onSelectHistory({ host: false })
store.handleChangeSettingTab('aiConfigs')
// @ts-expect-error Bookmark groups have no standalone settings editor.
store.handleChangeSettingTab('bookmarkGroups')
