import { desktopDbNames } from '../common/db-names.js'

export function preloadDesktopProfile ({ et, pre }) {
  if (et.isWebApp || !et.openCommonChannel || pre.requireAuth) return
  // Main authorizes the document in init before dispatching the other reads.
  // Keep rejections for initData's normal error and per-table fallback paths
  // even if these reads settle before React mounts.
  function read (...args) {
    const request = pre.runGlobalAsync(...args)
    request.catch(() => {})
    return request
  }
  const init = read('init')
  const tables = read('loadInitData', desktopDbNames)
  const storage = read('windowStorage')
  et.desktopStartup = {
    init,
    tables,
    storage,
    async take () {
      // The store is listening now. Wait for earlier writes (including the
      // final settings write of a restore) before selecting startup sessions.
      const [globs, revision] = await Promise.all([init, read('getProfileRevision')])
      if (revision !== globs.profileRevision) return { init, refreshConfig: true }
      return { init, tables, storage }
    }
  }
}
