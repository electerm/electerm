import managed from '../../client/store/index.ts'
import { StateStore, type ClientStore } from '../../client/store/store.ts'
import methods from '../../client/store/methods.ts'
import type { PendingStoreMethods } from '../../client/types/platform'
import type { StoreTab } from '../../client/store/init-state.ts'

const store: ClientStore = new StateStore()
managed satisfies ClientStore
window.store satisfies ClientStore
methods satisfies PendingStoreMethods
// @ts-expect-error The host can publish settings after the store is created.
store.config.tokenElecterm.trim()
store._config = { language: 'en_us' }
store.currentTab?.id.trim()
store.tabs[0] satisfies StoreTab
store.tabs[0].quickCommands?.[0].commands?.[0].command?.trim()
store.bookmarks.push({ id: 3, type: 'ssh', host: 'localhost' })
store.bookmarkTree.get(3)?.host?.trim()
store.bookmarkGroups.push('pending')
const group = store.bookmarkGroupTree.get(3)
if (group && typeof group !== 'string') group.bookmarkIds.push(3)
store.settingTab = 'widgets'
store.batchInputSelectedTabIds.map(id => id.toLowerCase())
// @ts-expect-error A tab ID is a string.
store.unseenTabIds.add(42)
// @ts-expect-error The computed width is read-only.
managed.width = 400
// @ts-expect-error A malformed tab cannot be inserted into the reactive array.
window.store.tabs.push({ id: 2 })
// @ts-expect-error The settings panel uses the registered settings tabs.
store.settingTab = 'missing'
// @ts-expect-error Cloning a settings draft must not erase its type.
store.settingSidebarList[0]?.typographicalError().toUpperCase()
// @ts-expect-error Only palettes with an explicit override include this key.
store.getUiThemeConfig()['terminal-background'].trim()
store.getThemeConfig().background?.trim()

managed.updateTab('tab1', { oscTitle: 'example' })
store.addItem({ id: 'test', name: 'test' }, 'workspaces')
store.editItem('id', { name: 'test' }, 'aiConfigs')
store.editItem(1, { title: 'New name' }, 'bookmarks')
// @ts-expect-error Updates to tab status must be strings.
managed.updateTab('tab1', { status: 1 })
// @ts-expect-error Only named item collections accept changes.
store.addItem({ id: 'no' }, 'invalid')
// @ts-expect-error A theme requires a name and both palettes.
store.addItem({ id: 'theme' }, 'terminalThemes')
