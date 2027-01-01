import { safeGetItemJSON, safeSetItemOnce } from '../../common/safe-local-storage.ts'
import type { Side } from '../../models/transfer'
import type { StoreTab } from '../../store/init-state'

interface Location {
  path: string
  item?: string | null
}

function isLocation (entry: unknown): entry is Location {
  return !!entry && typeof entry === 'object' && 'path' in entry &&
    typeof entry.path === 'string' && !!entry.path &&
    (!('item' in entry) || entry.item == null || typeof entry.item === 'string')
}

export function historyKey (type: Side, tab?: Pick<StoreTab, 'type' | 'host' | 'port' | 'srcId'>, account?: string) {
  if (type === 'local') return 'sftp-locations:["local"]'
  if (!account || !tab) return
  const ftp = tab.type === 'ftp'
  return 'sftp-locations:' + JSON.stringify([
    ftp ? 'ftp' : 'sftp', tab.host, String(tab.port || (ftp ? 21 : 22)), account, tab.srcId || ''
  ])
}

export function createLocationHistory (key: string | undefined, limit: number) {
  let entries: Location[] = []
  function read () {
    if (key) {
      try {
        const stored = safeGetItemJSON(key, [])
        if (Array.isArray(stored)) {
          entries = stored.filter(isLocation).slice(0, limit)
        }
      } catch {}
    }
    return entries
  }

  function remember (path: string, item?: string | null) {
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
