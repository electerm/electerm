import { tabFromBookmark, tabFromConnection } from '../../client/models/tab.ts'
import { fixBookmarkData } from '../../client/models/bookmark.ts'
import { applyProfile } from '../../client/models/profile.ts'
import { resolveConnection } from '../../client/models/connection.ts'
import { graphicsSessionOptions, terminalSessionOptions } from '../../client/models/session.ts'

const profiles = [
  { id: 7, username: 'user', identityFiles: ['key'] },
  { id: 'view', vnc: { viewOnly: false, qualityLevel: 0, providerSetting: 1 } }
] as const
const connection = resolveConnection({
  type: 'ssh',
  profile: 7,
  authType: 'profiles',
  privateKey: 'old',
  connectionHoppings: [{ host: 'jump', profile: 7, password: 'old' }]
}, profiles)
connection.username?.toUpperCase()
connection.identityFiles?.[0].toUpperCase()
// @ts-expect-error SSH profile resolution can remove a stale key.
connection.privateKey.toUpperCase()
// @ts-expect-error Jump hosts also lose their old credentials.
connection.connectionHoppings?.[0].password.toUpperCase()
// @ts-expect-error Each saved profile needs an ID.
resolveConnection(connection, [{ username: 'user' }])

const vnc = applyProfile({ type: 'vnc', profile: 'view', viewOnly: true, providerSetting: 'old' }, profiles)
vnc.qualityLevel?.toFixed()
// @ts-expect-error The selected protocol section can replace a provider field.
vnc.providerSetting.toUpperCase()

const config = { terminalType: 'xterm', sshReadyTimeout: 500, execLinux: 'bash', execLinuxArgs: ['-l'] }
const graphics = graphicsSessionOptions({ ...vnc, readyTimeout: 0, tabId: undefined }, config, 'viewer')
graphics.readyTimeout.toFixed()
graphics.proxy.toUpperCase()
// @ts-expect-error A tab field can override the supplied viewer ID.
graphics.tabId satisfies 'viewer'

const params = { cols: 80, rows: 24, execKey: 'execLinux' } as const
const { options, localShell } = terminalSessionOptions(connection, config, {
  ...params,
  extra: { type: 'ignored', shareFrom: 'token', runScripts: ['script'], term: undefined }
})
localShell.toUpperCase()
options.type satisfies 'local' | 'remote'
options.execLinuxArgs?.[0].toUpperCase()
// @ts-expect-error The defaults precede the tab and extra options.
options.term.toUpperCase()
// @ts-expect-error A sharing token from extra options is removed.
options.shareFrom.toUpperCase()
// @ts-expect-error Only platform executable keys may select a shell.
terminalSessionOptions({}, config, { ...params, execKey: 'execLinuxArgs' })
// @ts-expect-error Arguments are a list of strings.
terminalSessionOptions({ execLinuxArgs: '-l' }, config, params)

const saved = tabFromBookmark({ ...connection, id: 10 }, 'tab', { batch: 1 })
resolveConnection(saved, profiles)
const draft = fixBookmarkData({ host: 'example.org', provider: { id: 20 } })
const opened = tabFromConnection(draft, 'new')
resolveConnection(opened, profiles)

// @ts-expect-error An endpoint must not smuggle a non-string executable into the session.
resolveConnection({ execLinux: 23 }, [])
// @ts-expect-error Per-protocol settings follow the same command argument contract.
applyProfile({ type: 'rdp', profile: 1 }, [{ id: 1, rdp: { execWindowsArgs: 'bad' } }])
