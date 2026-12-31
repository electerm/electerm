import { desktopDbNames } from '../common/db-names.js'

// A second window can commit changes while this one is evaluating the UI
// bundle. Listen before requesting the snapshot, then hand off to the store.
function bufferChanges (pre) {
  const pending = new Set()
  let receive = name => pending.add(name)
  pre.ipcOnEvent('profile-change', (event, name) => receive(name))
  return handler => {
    receive = handler
    return pending
  }
}

export function preloadDesktopProfile ({ et, pre }) {
  if (et.isWebApp || !et.openCommonChannel || pre.requireAuth) return
  const handoff = bufferChanges(pre)
  // Main authorizes the document in init before dispatching the other reads.
  // Keep the promises for one initData call, including its normal error and
  // per-table fallback paths, even if they settle before React mounts.
  function read (...args) {
    const request = pre.runGlobalAsync(...args)
    request.catch(() => {})
    return request
  }
  const startup = {
    subscribe (handler) {
      const changed = handoff(handler)
      // Watchers start after sessions open. Discard any stale snapshot now
      // so a peer's edit takes effect before we choose the startup tabs.
      startup.refreshConfig = changed.has('config')
      if (desktopDbNames.some(name => changed.has(name))) startup.tables = null
      changed.clear()
    },
    init: read('init'),
    tables: read('loadInitData', desktopDbNames),
    storage: read('windowStorage')
  }
  et.desktopStartup = startup
}
