/**
 * transfer history related functions
 */

export default Store => {
  Store.prototype.clearTransferHistory = function () {
    window.store.transferHistory = []
  }

  Store.prototype.getTransferHistory = function () {
    return window.store.transferHistory
  }

  Store.prototype.addTransferHistory = function (item) {
    window.store.transferHistory.unshift(item)
  }
}

// Keep the full event stream available for batch transfers and automation.
export function currentHistory (store) {
  const result = []
  const id = store.activeTabId
  const session = store.transferSessions[id]
  for (const item of store.transferHistory) {
    if ((item.tabId || id) !== id || item.transferSession !== session) continue
    result.push(item)
  }
  return result
}

export function clearCurrentHistory () {
  const store = window.store
  const id = store.activeTabId
  const session = store.transferSessions[id]
  store.transferHistory = store.transferHistory.filter(item =>
    (item.tabId || id) !== id || item.transferSession !== session
  )
}
