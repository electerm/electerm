import type { Overlay, Without } from './overlay'
import type { DataId } from '../common/bookmark-types'
import deepCopy from 'json-deep-copy'
import { statusMap } from '../common/constants/connection.js'
import { paneMap } from '../common/constants/layout.js'

type LiveTab<T, Id extends DataId> = Without<T, 'id' | 'status' | 'pane'> & {
  id: Id
  status: typeof statusMap.processing
  pane: typeof paneMap.terminal
}

interface SourceBookmark {
  id?: DataId
  from?: string
  sshSftpSplitView?: boolean
}

interface OpenOptions {
  batch: number
  saved?: boolean
  sshSftpSplitView?: boolean
}

type BookmarkTab<T, Id extends DataId> = LiveTab<Without<T, 'from' | 'srcId' | 'batch' | 'sshSftpSplitView'>, Id> & {
  from?: string
  srcId: T extends { id: infer Source } ? Source : DataId | undefined
  batch: number
  sshSftpSplitView?: boolean
}

interface SessionFields {
  _reloadState?: object
  keepaliveEnabled?: boolean
  sshTunnelResults?: unknown
  oscTitle?: string
}

// A new tab gets a fresh runtime identity. The store assigns its layout and
// tabCount when inserting it. Resolve any profile later, on each connection.
export function tabFromConnection<T extends object, Id extends DataId> (connection: T, id: Id): LiveTab<T, Id> {
  return { ...connection, id, status: statusMap.processing, pane: paneMap.terminal }
}

// Only a saved bookmark owns changes made through its tab. A form draft
// still carries its temporary srcId, without claiming bookmark ownership.
export function tabFromBookmark<T extends object, Id extends DataId> (
  bookmark: T & SourceBookmark,
  id: Id,
  { batch, saved = true, sshSftpSplitView }: OpenOptions
) {
  const tab: LiveTab<SourceBookmark, Id> & { srcId?: DataId, batch?: number } =
    tabFromConnection<SourceBookmark, Id>(deepCopy(bookmark), id)
  if (saved) tab.from = 'bookmarks'
  tab.srcId = bookmark.id
  if (sshSftpSplitView !== undefined) tab.sshSftpSplitView = sshSftpSplitView
  tab.batch = batch
  return tab as BookmarkTab<T, Id>
}

type Reopened<T, Changes, State> = Without<Overlay<T, Changes>, keyof SessionFields> & {
  _reloadState?: State
}

// A reload retains nested references while a duplicate supplies a deep copy.
// Only the newly captured screen belongs to the replacement session.
export function reopenTab<T extends object, Changes extends object, State extends object = never> (
  tab: T,
  changes: Changes,
  reloadState?: State | false | null
) {
  const next: SessionFields = { ...tab, ...changes }
  delete next._reloadState
  delete next.keepaliveEnabled
  delete next.sshTunnelResults
  delete next.oscTitle
  if (reloadState) next._reloadState = reloadState
  return next as Reopened<T, Changes, State>
}
