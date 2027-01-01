import { isEqual } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import type { DataId } from '../common/bookmark-types'
import { terminalRemoteType } from '../common/constants/connection.ts'
import { maxHistory } from '../common/constants/bookmark.ts'

interface Connection extends Record<string, unknown> {
  type?: string
  host?: string
  from?: string
  remoteRoom?: string
}

interface Entry<T> {
  id: DataId
  tab?: Partial<T>
  time?: number
  count?: number
}

// A history entry opens a fresh session. Live UI state and transport
// handles should neither create duplicates nor be replayed on a new tab.
const liveFields = new Set([
  'id', 'from', 'srcId', 'status', 'pane', 'batch', 'tabCount',
  'sftpCreated', 'sshSftpSplitView', 'sshTunnelResults', 'displayRaw',
  'autoReConnect', '_reloadState', 'isPinned', 'oscTitle', 'autoTitle',
  'isTransporting', 'keepaliveEnabled'
])

export function recordConnection<T extends Connection> (
  history: Entry<T>[], tab: T, now: number, createId: () => string
) {
  // Temporary invitations and widget-provided credentials must not be replayed.
  if (!tab.type && !tab.host) return
  if (typeof tab.from === 'string' && tab.from.startsWith('widget:')) return
  const remote = tab.type === terminalRemoteType
  if (remote && tab.remoteRoom) return

  const keys = Object.keys(tab).filter(key => !liveFields.has(key) && !(remote && key === 'password'))
  const index = history.findIndex(({ id, tab: saved }) =>
    id != null && saved && keys.every(key => isEqual(saved[key], tab[key])))

  if (index === -1) {
    const saved = deepCopy(Object.fromEntries(keys.map(key => [key, tab[key]])))
    history.unshift({ id: createId(), tab: saved, time: now, count: 1 })
  } else {
    const [entry] = history.splice(index, 1)
    entry.count = (entry.count || 0) + 1
    entry.time = now
    history.unshift(entry)
  }
  // Also repair oversized lists created by older versions on the next write.
  if (history.length > maxHistory) history.splice(maxHistory)
}
