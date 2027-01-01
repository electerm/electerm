import { preloadDesktopProfile } from '../../client/entry/desktop-startup.ts'
import { scheduleStartupTasks } from '../../client/store/startup-tasks.ts'
import { addTabFromCommandLine } from '../../client/store/load-data.ts'
import type { StartupData } from '../../client/types/startup'

const { et, store, pre } = window
preloadDesktopProfile(window)
const launch = await et.desktopStartup?.take()
if (launch && !launch.refreshConfig) {
  await launch.tables
  const storage = await launch.storage
  storage?.layout?.trim()
}
await store.initApp(launch)
store.checkForDbUpgrade() satisfies Promise<boolean>
store.openInitSessions() satisfies Promise<boolean>
scheduleStartupTasks(store)
store.addTabFromCommandLine(null, { vvFile: '/tmp/session.vv' })
await addTabFromCommandLine(store, { argv: ['user@example.test'], options: { port: '22' } })
pre.ipcOnEvent('add-tab-from-command-line', store.addTabFromCommandLine)
pre.ipcOnEvent('open-tab', (_, tab) => store.ipcOpenTab(tab))
const init = pre.runGlobalAsync('init')
const tables = pre.runGlobalAsync('loadInitData', ['bookmarks'])
const storage = pre.runGlobalAsync('windowStorage')
const fresh: StartupData = { init, tables, storage }
store.initApp(fresh)
// @ts-expect-error Invalidated startup reads are never reused after a profile change.
store.initApp({ init, tables, storage, refreshConfig: true })
// @ts-expect-error Arguments from the launcher are strings.
store.addTabFromCommandLine(null, { argv: [true] })
// @ts-expect-error A window storage snapshot contains text or a deletion.
pre.runGlobalAsync('windowStorage', { layout: 4 })
