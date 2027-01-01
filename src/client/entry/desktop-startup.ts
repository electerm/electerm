import { desktopDbNames } from '../common/db-names.ts'

export function preloadDesktopProfile ({ et, pre }: Pick<typeof window, 'et' | 'pre'>) {
  if (et.isWebApp || !et.openCommonChannel || pre.requireAuth) return
  // Main authorizes the document in init before dispatching the other reads.
  // Keep rejections for initData's normal error and per-table fallback paths
  // even if these reads settle before React mounts.
  function read<T> (request: Promise<T>) {
    request.catch(() => {})
    return request
  }
  const init = read(pre.runGlobalAsync('init'))
  const tables = read(pre.runGlobalAsync('loadInitData', desktopDbNames))
  const storage = read(pre.runGlobalAsync('windowStorage'))
  et.desktopStartup = {
    init,
    tables,
    storage,
    async take () {
      // The store is listening now. Wait for earlier writes (including the
      // final settings write of a restore) before selecting startup sessions.
      const [globs, revision] = await Promise.all([init, read(pre.runGlobalAsync('getProfileRevision'))])
      if (revision !== globs.profileRevision) return { init, refreshConfig: true }
      return { init, tables, storage }
    }
  }
}
