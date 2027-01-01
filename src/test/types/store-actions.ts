import { onConfirmExit } from '../../client/services/window.ts'
import initSettingItem from '../../client/common/init-setting-item.ts'
import type { loadOnlineThemes } from '../../client/common/online-themes.ts'

declare const online: Awaited<ReturnType<typeof loadOnlineThemes>>[number]
const { store } = window
onConfirmExit(store.beforeExitApp)
window.pre.ipcOnEvent('checkupdate', () => store.onCheckUpdate(true))
store.toggleSessFullscreen(true)
store.onResize()?.then(() => {})
store.storeAssign({ termSearchMatchCount: 3 })
store.setTermSearchOption({ wholeWord: true })
store.zoomTerminal(-1)
store.setTerminalInfos(['uptime'])
store.getLangName()?.trim()
store.onError(new Error())
// @ts-expect-error Desktop exit actions use the bridge action names.
store.beforeExitApp({}, 'doRestart')
// @ts-expect-error Search options have boolean values.
store.setTermSearchOption({ regex: 'true' })
// @ts-expect-error A store patch must match the observable state.
store.storeAssign({ termSearchMatchCount: '3' })
// @ts-expect-error Terminal zoom accepts a signed number.
store.zoomTerminal('in')
// @ts-expect-error Fullscreen is a flag.
store.toggleSessFullscreen('yes')

// Manate wraps these methods when constructing the managed store.
// @ts-expect-error The store has no Lodash timer controls.
store.onResize.cancel()
// @ts-expect-error The bound zoom action has no flush method.
store.zoomTerminal.flush()
store.setConfig({ theme: 'default', favoriteThemeIds: [1, 'a'] }, 2)
store.setConfig({ skipVersion: '8.1.0', keywords: [{ keyword: 'ok', color: 'green' }] })
store.updateConfig({ shortcuts: { newTab_shortcut: 'ctrl+t' } })
store.setLayout('c2', false)
// @ts-expect-error Only layouts with a split configuration can be activated.
store.setLayout('c4')
// @ts-expect-error A config write version is numeric.
store.setConfig({}, '1')

store.setSettingItem(online)
store.setSettingItem(store.terminalThemes[0])
store.setSettingItem(initSettingItem([], 'terminalThemes'))
store.setConfig({ syncSetting: { autoSync: true, autoSyncDirection: 'download', webdavServerUrl: '', webdavSkipVerify: false } })
// @ts-expect-error Sync preferences keep their boolean types.
store.setConfig({ syncSetting: { autoSync: 'false' } })
// @ts-expect-error Settings rows only accept string or number IDs.
store.setSettingItem({ id: false })

const group = store.bookmarkGroups[0]
if (typeof group !== 'string') {
  store.storeAssign({ openMoveModal: true, moveItem: group, moveItemIsGroup: true })
}
store.storeAssign({ openMoveModal: true, moveItem: store.bookmarks[0], moveItemIsGroup: false })

store.updateConfig({ copyWhenSelect: true, mouseEventsRequireAlt: false })
store.setConfig({ rightClickBehavior: 'paste', customCss: '', disableKeywordHighlight: false })
// @ts-expect-error Toggle settings only accept booleans.
store.setConfig({ ctrlOrMetaOpenTerminalLink: 'off' })
// @ts-expect-error Right click must use a supported action.
store.updateConfig({ rightClickBehavior: 'unknown' })
