import initWatch from '../../client/store/watch.ts'
import { observeProfile } from '../../client/store/profile-sync.ts'
import { widgetThemeHost } from '../../client/common/widget-theme.ts'

const { store } = window
initWatch(store)
initWatch(store, observeProfile(store))
// @ts-expect-error A desktop watcher needs the full profile observer.
initWatch(store, { start () {} })

window.watchaddressBookmarksLocal?.reseed?.()
if (window.watchbookmarks) {
  window.watchbookmarks.stop()
  window.watchbookmarks.overwriteIds = new Set([1, '1'])
  // @ts-expect-error Overwrites select row IDs, not whole bookmarks.
  window.watchbookmarks.overwriteIds = new Set(store.bookmarks)
  window.watchbookmarks.start()
}
if (window.watchquickCommands) {
  window.watchquickCommands.skipExisting = true
  // @ts-expect-error The import flag is boolean.
  window.watchquickCommands.skipExisting = 'true'
}
// @ts-expect-error Tabs are live renderer state, not a persisted table.
window.watchtabs?.stop()

widgetThemeHost.setTheme(store.getBaseTheme())
widgetThemeHost.setTheme({ id: 1 })
// @ts-expect-error A theme ID must be a string or number.
widgetThemeHost.setTheme({ id: false })
