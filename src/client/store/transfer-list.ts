/**
 * file transfer list related functions
 */

import uid from '../common/uid'
import message from '../components/common/message'
import type { DataId } from '../common/bookmark-types'
import { transferTabs, type FileTransfer, type TransferTab } from '../models/transfer.ts'

export { transferTabs }

const { assign } = Object

// The source still renders its file pane while another window prepares
// the tab. No new queue entry may depend on that pane during the handoff.
export const offeredTabs = new Set<DataId>()

export default {
  handleTransferTab (tab: TransferTab) {
    window.store.transferTab = tab
  },

  updateTransfer (id: DataId, update: Partial<FileTransfer>) {
    const { fileTransfers } = window.store
    const index = fileTransfers.findIndex(t => t.id === id)
    if (index < 0) {
      return
    }
    assign(fileTransfers[index], update)
  },

  addTransferList (items: readonly FileTransfer[]) {
    const { fileTransfers, tabs } = window.store
    // An approval dialog can also finish after the tab has already left.
    const available = new Set<DataId>(tabs.map(tab => tab.id))
    if (items.some(item => transferTabs(item).some(id => offeredTabs.has(id) || !available.has(id)))) {
      message.warning('A file transfer tab is moving or closed. Retry the transfer in its current window.')
      return false
    }
    const transferBatch = uid()
    const nextItems = items.map(t => {
      t.transferBatch = transferBatch
      return t
    })
    fileTransfers.push(...nextItems)
    return true
  },

  pauseAll () {
    const { fileTransfers } = window.store
    const len = fileTransfers.length
    for (let i = 0; i < len; i++) {
      fileTransfers[i].pausing = true
    }
  },

  resumeAll () {
    const { fileTransfers } = window.store
    const len = fileTransfers.length
    for (let i = 0; i < len; i++) {
      fileTransfers[i].pausing = false
    }
  },

  cancelAll () {
    window.store.fileTransfers = []
  }
}
