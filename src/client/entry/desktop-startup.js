import { desktopDbNames } from '../common/db-names.js'

// A second window can commit changes while this one is evaluating the UI
// bundle. Listen before requesting the snapshot, then hand off to the store.
function bufferChanges (pre) {
  const pending = new Set()
  let receive = name => pending.add(name)
  pre.ipcOnEvent('profile-change', (event, name) => receive(name))
  return handler => {
    receive = handler
    for (const name of pending) handler(name)
    pending.clear()
  }
}

export function preloadDesktopProfile ({ et, pre }) {
  if (et.isWebApp || !et.openCommonChannel || pre.requireAuth) return
  const subscribe = bufferChanges(pre)
  // Main authorizes the document in init before dispatching the other reads.
  // Keep the promises for one initData call, including its normal error and
  // per-table fallback paths, even if they settle before React mounts.
  function read (...args) {
    const request = pre.runGlobalAsync(...args)
    request.catch(() => {})
    return request
  }
  et.desktopStartup = {
    subscribe,
    init: read('init'),
    tables: read('loadInitData', desktopDbNames),
    storage: read('windowStorage')
  }
}
