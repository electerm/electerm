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
