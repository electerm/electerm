import { parseVv, parseIni } from '../../client/common/parse-vv.ts'
import { vvToTab } from '../../client/common/vv-to-tab.ts'
import { activeWatchers, watcherDetailMap, watcherLabels, watcherIntervalMs } from '../../client/common/custom-watcher.ts'

const file = parseVv('[virt-viewer]\ntype=spice\nhost=example.org')
// @ts-expect-error A rejected file cannot be opened.
vvToTab(file)
if (file.ok) {
  file.fields.host.toUpperCase()
  file.type satisfies 'spice'
  const tab = vvToTab(file, { filePath: '/tmp/sample.vv', id: 123, viewOnly: true })
  tab.id.toFixed()
  tab.host.toUpperCase()
  tab.port.toFixed()
  tab.viewOnly satisfies boolean
  tab.ca?.toUpperCase()
  // @ts-expect-error The path supplies the title and is never forwarded.
  tab.filePath.toUpperCase()
} else {
  file.error.toUpperCase()
}
const groups = parseIni('[virt-viewer]\ntype=spice')
// @ts-expect-error INI sections and keys can be absent.
groups.ovirt.host.toUpperCase()

const watchers = activeWatchers([{ id: 'clock', command: 'date' }])
watcherIntervalMs(watchers[0]).toFixed()
const labels = watcherLabels(watchers)
// @ts-expect-error Labels are sparse.
labels.cpu.toUpperCase()
const details = watcherDetailMap(watchers, { clock: { status: 'ready', output: '12:00' } })
details.clock?.watcher.interval.toFixed()
details.clock?.state?.output.toUpperCase()
// @ts-expect-error An active watcher might not have a result yet.
details.clock?.state.output.toUpperCase()

if (file.ok) {
  const options: { port?: string, viewOnly?: true } = {}
  const tab = vvToTab(file, options)
  tab.port satisfies string | number | undefined
  // @ts-expect-error The default port is numeric when the override is absent.
  tab.port?.toUpperCase()
  // @ts-expect-error The file may retain its default false value.
  tab.viewOnly satisfies true | undefined
}

if (file.ok) {
  const overrides: Record<string, string> = { title: 'console' }
  const tab = vvToTab(file, overrides)
  tab.port satisfies number | string
  // @ts-expect-error The dictionary need not contain a port.
  tab.port.toUpperCase()
}
