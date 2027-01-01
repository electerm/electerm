/**
 * transfer history related functions
 */

export default {
  clearTransferHistory () {
    window.store.transferHistory = []
  },

  getTransferHistory () {
    return window.store.transferHistory
  },

  addTransferHistory (item) {
    window.store.transferHistory.unshift(item)
  }
}
