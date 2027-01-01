import { resolveConnection } from '../../client/models/connection.ts'
import { fixBookmarkData, validateBookmarkData } from '../../client/models/bookmark.ts'
import { tabFromBookmark, tabFromConnection, reopenTab } from '../../client/models/tab.ts'
import { transferTabs, transferRefId, transferHistoryEntry } from '../../client/models/transfer.ts'

const source = { id: 7, host: 'host', port: null, title: 'saved', provider: { enabled: true } }
const fixed = fixBookmarkData(source)
fixed.type.toUpperCase()
fixed.provider.enabled satisfies boolean
fixed.port satisfies number | string | null | undefined
// @ts-expect-error An input port of null can be replaced with a default.
fixed.port satisfies null
fixBookmarkData(null) satisfies null
validateBookmarkData(null).errors[0].toUpperCase()

const live = tabFromConnection(source, 'live')
live.id.toUpperCase()
live.status satisfies 'processing'
live.pane satisfies 'terminal'
const tab = tabFromBookmark(source, 'tab', { batch: 0 })
tab.srcId.toFixed()
tab.batch.toFixed()
tab.provider.enabled satisfies boolean
const draft = tabFromBookmark({ title: 'draft' }, 'temp', { batch: 1, saved: false })
// @ts-expect-error A form draft need not have a saved source.
draft.srcId.toString()
const changes: { id?: number } = {}
const reopened = reopenTab({ ...tab, oscTitle: 'old', _reloadState: { old: true } }, changes, { cwd: '/new' })
reopened._reloadState?.cwd.toUpperCase()
// @ts-expect-error An optional replacement ID may leave the original string in place.
reopened.id?.toFixed()
// @ts-expect-error The old title does not carry across sessions.
reopened.oscTitle.toUpperCase()
// @ts-expect-error Only the new screen is available.
reopened._reloadState?.old.valueOf()

const job = { id: 'tx', tabId: 1, fromFile: { size: 42 }, next: { id: 'next' } }
transferTabs(job) satisfies (number | string)[]
transferRefId(job).toUpperCase()
const success = transferHistoryEntry(job, 12, { startTime: 1, size: 7, speed: '7B/s' })
success.next satisfies null
success.fromFile.size.toFixed()
const failure = transferHistoryEntry(job, 13, { error: 'failed' })
failure.next.id.toUpperCase()
failure.error.toUpperCase()
// @ts-expect-error An error does not carry success statistics.
failure.speed.toString()

declare const outcome: { startTime: number, size: number, speed: string, error?: string }
const history = transferHistoryEntry(job, 14, outcome)
// @ts-expect-error A failed result carries no fresh statistics.
history.speed.toUpperCase()
// @ts-expect-error A failed result keeps the pending next step.
history.next satisfies null

resolveConnection(tabFromConnection(fixed, 'implicit'), [])
fixed.port.toFixed()
fixBookmarkData({ type: 'ftp', port: null }).port.toFixed()
fixBookmarkData({ type: 'serial', baudRate: null }).baudRate.toFixed()
// @ts-expect-error Custom protocols do not get an SSH default.
fixBookmarkData({ type: 'custom', port: null }).port.toFixed()
const resolved = resolveConnection({ host: 'example' }, [])
const active = tabFromConnection(resolved, 'active')
active.host?.toUpperCase()
const renamed = reopenTab(active, { title: 'renamed' })
renamed.id.toUpperCase()
renamed.host?.toUpperCase()

declare const destination: { host: string } | { type: 'serial', path: string }
const choice = fixBookmarkData(destination)
// @ts-expect-error Serial bookmarks have no default network port.
choice.port.toFixed()
if (choice.type === 'serial') {
  choice.path.toUpperCase()
  choice.baudRate.toFixed()
} else {
  choice.host.toUpperCase()
  choice.port.toFixed()
}
declare const network: { type: 'ssh', host: string } | { type: 'ftp', host: string, port: string }
const port = fixBookmarkData(network).port
// @ts-expect-error The supplied FTP port may still be a string.
port.toFixed()

declare const original: { type: 'ssh', port: string } | { type: 'local' }
const update: { port?: number } = {}
const changed = reopenTab(original, update)
// @ts-expect-error If no port is supplied an SSH tab retains its string port.
changed.port?.toFixed()
if (changed.type === 'local') changed.port?.toFixed()

const mapped = [{ host: 'example' }].map(fixBookmarkData)
mapped[0].host.toUpperCase()
mapped[0].port.toFixed()
