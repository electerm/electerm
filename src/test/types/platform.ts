import type { StartupHost, StartupAddon } from '../../client/types/terminal-startup'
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
pre.versions.electron?.toUpperCase()
// @ts-expect-error The preload parsed the version map.
pre.versions.toUpperCase()
pre.join(pre.tempDir, pre.basename('session.log')).toUpperCase()
pre.readClipboard()?.trim()
// @ts-expect-error Platform paths are strings.
pre.resolve(42)
const isMac = et.isMac ?? pre.isMac
isMac satisfies boolean
et.url?.('/icons/')
// @ts-expect-error Hosts may omit the web URL resolver.
et.url('/icons/')
// @ts-expect-error Some hosts lack a file picker.
api?.openDialog({})
const selection = await api?.openDialog?.({})
// @ts-expect-error Web uploads can contain the file payload.
selection?.join(',')
if (selection && !Array.isArray(selection)) selection.fileContent.trim()

pre.runSync('isMaximized') satisfies boolean
pre.runGlobalAsync('setBackgroundColor', null) satisfies Promise<void>
const size = await pre.runGlobalAsync('getScreenSize')
pre.runGlobalAsync('setWindowSize', {
  innerWidth: 1200, height: 800, screenWidth: size.width, screenHeight: size.height, isMobile: false, isMaximized: false
})
// @ts-expect-error The screen size alone cannot restore window proportions.
pre.runGlobalAsync('setWindowSize', size)
size.width.toFixed()
// @ts-expect-error Known commands check the payload.
pre.runGlobalAsync('setTitleBarOverlay', { color: '#000' })
// @ts-expect-error getLocale expects a language ID.
pre.runSync('getLocale', false)
// @ts-expect-error A host-specific reply must be narrowed first.
pre.runSync('extension', {}).trim()
const extension = await pre.runGlobalAsync('extension')
// @ts-expect-error Awaiting an untyped response leaves its shape unknown.
extension.id.toString()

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

declare const mixedAction: 'setTitle' | 'quit'
// @ts-expect-error A possible setTitle command requires its own payload.
pre.runGlobalAsync(mixedAction)
// @ts-expect-error A possible quit command does not take a title.
pre.runGlobalAsync(mixedAction, 'title')
declare const syncAction: 'writeClipboard' | 'getConstants'
// @ts-expect-error A possible writeClipboard requires text.
pre.runSync(syncAction)

const session = { pid: 'tab', attachToken: 'token' }
const socket = et.openSessionSocket?.(session, { route: 'terminals', id: 'tab', query: {}, protocols: [] })
const dropped = socket?.send('input') === false
dropped satisfies boolean

declare const terminal: StartupHost
declare const attach: StartupAddon
const rejected = terminal.sendControl?.('input') === false ||
  terminal.socket?.send('input') === false ||
  attach._sendData('input') === false ||
  attach.sendToServer('input') === false
rejected satisfies boolean
// @ts-expect-error A channel requires an identifier.
et.openSessionSocket?.(session, { route: 'sftp' })
// @ts-expect-error The preload requires a route, too.
api?.requestSessionPort?.('tab', 'token', 'request', { id: 'tab' })

const imageAvailable = pre.runSync('hasClipboardImage')
imageAvailable satisfies boolean | null
// @ts-expect-error A failed clipboard read produces a null reply.
imageAvailable.valueOf()

// A web session can use its own URL, but the desktop bridge needs a ticket.
// @ts-expect-error A PID alone cannot open a desktop channel.
et.openSessionSocket?.({ pid: 'tab' }, { route: 'terminals', id: 'tab' })
const dimensions = { width: 1024, height: 768 }
et.graphicsTarget?.(session, 'spice', dimensions).toUpperCase()
et.graphicsTarget?.(session, 'rdp', dimensions).toUpperCase()
// @ts-expect-error noVNC can receive a socket directly.
et.graphicsTarget?.(session, 'vnc', dimensions).toUpperCase()
