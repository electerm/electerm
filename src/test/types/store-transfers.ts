import { transferHistoryEntry, type FileTransfer } from '../../client/models/transfer.ts'
import { offeredTabs, transferTabs } from '../../client/store/transfer-list.ts'

const { store } = window
const job: FileTransfer = {
  id: 'download',
  tabId: 'source',
  targetTabId: 'target',
  typeFrom: 'remote',
  typeTo: 'local',
  fromPath: '/folder',
  toPath: '/temp',
  fromFile: { isDirectory: true, size: 4096 },
  remote2remoteStep: 1,
  remote2remoteId: 'copy'
}
store.addTransferList([job]) satisfies boolean
transferTabs(job).some(id => offeredTabs.has(id))
store.updateTransfer(job.id, { transferred: 20, percent: null, totalBytes: null, leftTime: null })
store.fileTransfers[0].fromFile?.size?.toFixed()
store.addTransferHistory(transferHistoryEntry(job, 10, { error: 'cancelled' }))
store.addTransferHistory(transferHistoryEntry(job, 12, { startTime: 1, size: 42, speed: '4KB/s' }))
store.handleTransferTab('history')
store.getTransferHistory()[0].finishTime.toFixed()
store.transferHistory[0].error?.trim()

// @ts-expect-error Pane IDs cannot be tab objects.
offeredTabs.add({ id: job.tabId })
// @ts-expect-error A protocol name is not a transfer side.
store.addTransferList([{ ...job, typeTo: 'ftp' }])
// @ts-expect-error The UI formats numeric progress as a percentage.
store.updateTransfer(job.id, { percent: '50%' })
// @ts-expect-error Directory totals can be unknown.
store.fileTransfers[0].totalBytes.toFixed()
// @ts-expect-error The history records a finish timestamp for each job.
store.addTransferHistory(job)
// @ts-expect-error Failed transfers may lack a final size.
store.getTransferHistory()[0].size.toFixed()
// @ts-expect-error The footer has separate queue and history tabs.
store.handleTransferTab('upload')
