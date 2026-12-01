import { safeGetItemJSON, safeSetItemOnce } from '../../common/safe-local-storage.js'

export function historyKey (type, tab, account) {
  if (type === 'local') return 'sftp-locations:["local"]'
  if (!account) return
  const ftp = tab.type === 'ftp'
  return 'sftp-locations:' + JSON.stringify([
    ftp ? 'ftp' : 'sftp', tab.host, String(tab.port || (ftp ? 21 : 22)), account, tab.srcId || ''
  ])
}

export function createLocationHistory (key, limit) {
  let entries = []
  function read () {
    if (key) {
      try {
        const stored = safeGetItemJSON(key, [])
        if (Array.isArray(stored)) {
          entries = stored.filter(entry => entry && typeof entry.path === 'string' && entry.path &&
            (entry.item == null || typeof entry.item === 'string')).slice(0, limit)
        }
      } catch {}
    }
    return entries
  }

  function remember (path, item) {
    const next = [{ path, item }, ...read().filter(entry => entry.path !== path)].slice(0, limit)
    entries = next
    if (key) {
      try {
        safeSetItemOnce(key, JSON.stringify(next))
      } catch {
        // Keep this pane usable if its storage is blocked or full.
        key = undefined
      }
    }
  }

  return { read, remember }
}
