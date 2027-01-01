import type { ExitAction, IpcListener } from '../../client/types/ipc'

const { api, pre, et, store } = window
const { language, lang } = pre.runSync('getLocale', window.initLanguage)
window.translate(lang.title ?? 'title').toUpperCase()
window.getLang(language).title?.toUpperCase()
// @ts-expect-error A dictionary may be missing a translation.
window.getLang().title.toUpperCase()
// @ts-expect-error Translation keys are strings.
window.translate(1)

api?.runSync?.('getConstants').versions.toUpperCase()
pre.versions.electron.toUpperCase()
// @ts-expect-error The preload parsed the version map.
pre.versions.toUpperCase()
pre.join(pre.tempDir, pre.basename('session.log')).toUpperCase()
pre.readClipboard()?.trim()
// @ts-expect-error Platform paths are strings.
pre.resolve(42)
const platform: boolean = et.isMac ?? pre.isMac
platform.valueOf()
et.url?.('/icons/')
// @ts-expect-error Hosts may omit the web URL resolver.
et.url('/icons/')
// @ts-expect-error Some hosts lack a file picker.
api?.openDialog({})
const selection = await api?.openDialog?.({})
// @ts-expect-error A web upload is a file payload, not a path array.
selection?.join(',')
if (selection && !Array.isArray(selection)) selection.fileContent.trim()

pre.runSync('isMaximized') satisfies boolean
pre.runGlobalAsync('setBackgroundColor', null) satisfies Promise<void>
const size = await pre.runGlobalAsync('getScreenSize')
pre.runGlobalAsync('setWindowSize', size)
size.width.toFixed()
// @ts-expect-error Known commands check the payload.
pre.runGlobalAsync('setTitleBarOverlay', { color: '#000' })
// @ts-expect-error getLocale expects a language ID.
pre.runSync('getLocale', false)
// @ts-expect-error A host-specific reply must be narrowed first.
pre.runSync('extension', {}).trim()
// @ts-expect-error Awaiting an untyped response leaves its shape unknown.
;(await pre.runGlobalAsync('extension')).id.toString()

const confirm: IpcListener<'confirm-exit'> = (_, action) => {
  action satisfies ExitAction
  pre.runGlobalAsync(action)
}
pre.ipcOnEvent('confirm-exit', confirm)
pre.ipcOffEvent('confirm-exit', confirm)
// @ts-expect-error Profile notifications do not carry an exit action.
pre.ipcOnEvent('profile-change', confirm)

store.currentTab?.id.toUpperCase()
store.tabs[0].batch.toFixed()
// @ts-expect-error A tab can be absent during startup.
store.currentTab.id.toUpperCase()
// @ts-expect-error Tab IDs are strings.
store.tabs[0].id.toFixed()
