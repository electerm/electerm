import { captureSshSessionState, type TabInput } from '../../client/store/tab.ts'
import { tabFromBookmark } from '../../client/models/tab.ts'
import type { StoreTab } from '../../client/store/init-state'
import store from '../../client/store/index.ts'

const tab = store.getTabs()[0]
const input: TabInput = { type: 'local', batch: '1' }
store.addTab(input) satisfies string | undefined
store.addTab(undefined, undefined, 1)
store.addTab(tabFromBookmark(store.bookmarks[0], 'new', { batch: 1 }))
store.setTabs([tab])
store.updateTab(tab.id, { isPinned: true, oscTitle: 'test' })
store.reloadTab() satisfies StoreTab | undefined
store.duplicateTab(tab.id, true)
store.removeTabs({ batch: 1 })
store.removeTabs((row, index) => row.batch === index)
store.confirmClosing(() => [tab], () => store.delTab(tab.id))
store.closeTabs([{ id: tab.id }])
store.clickTab(tab.id, tab.batch)
store.clickBioTab(-1)
store.getTabs()[0].tabCount.toFixed()
captureSshSessionState(tab, store.config)?.screen?.trim()
// @ts-expect-error A new tab still requires a string host if supplied.
store.addTab({ host: false })
// @ts-expect-error A live tab needs the generated session fields.
store.setTabs([input])
// @ts-expect-error Stored counts are numeric.
store.updateTab(tab.id, { tabCount: true })
// @ts-expect-error A predicate must choose whether to close each tab.
store.removeTabs(() => 'yes')
// @ts-expect-error Pending transfer metadata cannot be a bare snapshot.
store.addTab(tab, undefined, 0, { ticket: 'opaque' })
// @ts-expect-error A switch moves one tab in either direction.
store.clickBioTab(3)

// Older rows can be missing either value.
store.history.push({ id: 'missing' }, { id: 'match', tab: { host: 'host' } })
// @ts-expect-error Read the saved tab only when it exists.
store.history[0].tab.host?.trim()
// @ts-expect-error Timestamps are not guaranteed on imported history.
store.history[0].time.toFixed()
