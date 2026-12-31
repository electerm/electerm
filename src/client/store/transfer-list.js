/**
 * file transfer list related functions
 */

import uid from '../common/uid'
import message from '../components/common/message'

const { assign } = Object

// The source still renders its file pane while another window prepares
// the tab. No new queue entry may depend on that pane during the handoff.
export const offeredTabs = new Set()

export function transferTabs (item) {
  return [item.tabId, item.localTabId, item.targetTabId].filter(Boolean)
}

export default Store => {
  Store.prototype.handleTransferTab = function (tab) {
    window.store.transferTab = tab
  }

  Store.prototype.updateTransfer = function (id, update) {
    const { fileTransfers } = window.store
    const index = fileTransfers.findIndex(t => t.id === id)
    if (index < 0) {
      return
    }
    assign(fileTransfers[index], update)
  }

  Store.prototype.addTransferList = function (items) {
    const { fileTransfers, tabs } = window.store
    // An approval dialog can also finish after the tab has already left.
    const available = new Set(tabs.map(tab => tab.id))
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
  }

  Store.prototype.pauseAll = function () {
    const { fileTransfers } = window.store
    const len = fileTransfers.length
    for (let i = 0; i < len; i++) {
      fileTransfers[i].pausing = true
    }
  }

  Store.prototype.resumeAll = function () {
    const { fileTransfers } = window.store
    const len = fileTransfers.length
    for (let i = 0; i < len; i++) {
      fileTransfers[i].pausing = false
    }
  }

  Store.prototype.cancelAll = function () {
    window.store.fileTransfers = []
  }
}
