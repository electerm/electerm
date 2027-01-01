/**
 * transfer history related functions
 */

import type { TransferHistory } from '../models/transfer'

export default {
  clearTransferHistory () {
    window.store.transferHistory = []
  },

  getTransferHistory (): TransferHistory[] {
    return window.store.transferHistory
  },

  addTransferHistory (item: TransferHistory) {
    window.store.transferHistory.unshift(item)
  }
}
