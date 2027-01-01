import type { Identified } from '../../common/bookmark-types'
import type { Side, TransferFile } from '../../models/transfer'

export interface DropTab extends Identified {
  host?: string
}

export interface DraggedFile extends TransferFile {
  type: Side
}

// Remote paths belong to a connection, even when two sessions have the
// same host name. Never fall back to moving files on the destination server
// if the source was closed while dragging.
export function dropRoute<T extends DropTab> (files: readonly DraggedFile[], toType: Side, target: T, tabs?: readonly T[]) {
  const [first] = files
  if (!first || files.some(f => f.type !== first.type || f.tabId !== first.tabId)) return null
  if (first.type !== 'remote' || first.tabId === target.id) return { tab: target }
  const source = tabs?.find(tab => tab.id === first.tabId && tab.host === first.host)
  if (!source) return null
  return { tab: source, remoteToRemote: toType === 'remote' }
}
