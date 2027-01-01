import { onConfirmExit } from '../../client/services/window.ts'

const { store } = window
onConfirmExit(store.beforeExitApp)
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
// @ts-expect-error A config write version is numeric.
store.setConfig({}, '1')
