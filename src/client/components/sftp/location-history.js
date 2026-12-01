import { safeGetItemJSON, safeSetItemOnce } from '../../common/safe-local-storage.js'

export function historyKey (type, tab) {
  const ftp = tab.type === 'ftp'
  const scope = type === 'local'
    ? ['local']
    : [
        ftp ? 'ftp' : 'sftp', tab.host, String(tab.port || (ftp ? 21 : 22)),
        (ftp ? tab.user : tab.username) || '', tab.srcId || ''
      ]
  return 'sftp-locations:' + JSON.stringify(scope)
}

export function readLocations (key) {
  try {
    const stored = safeGetItemJSON(key, [])
    if (Array.isArray(stored)) {
      return stored.filter(entry => entry && typeof entry.path === 'string' && entry.path &&
        (entry.item == null || typeof entry.item === 'string'))
    }
  } catch {}
  return []
}

export function rememberLocation (key, path, item, limit, fallback) {
  // Read on write so two tabs visiting different folders keep both visits.
  const stored = readLocations(key)
  const known = new Set(stored.map(entry => entry.path))
  const previous = [...stored, ...fallback.filter(entry => !known.has(entry.path))]
  const next = [{ path, item }, ...previous.filter(entry => entry.path !== path)].slice(0, limit)
  try {
    safeSetItemOnce(key, JSON.stringify(next))
  } catch {
    // Storage may be unavailable. The pane still keeps its session history.
  }
  return next
}
