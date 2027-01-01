import deepCopy from 'json-deep-copy'
import { statusMap } from '../common/constants/connection.js'
import { paneMap } from '../common/constants/layout.js'

// A new tab gets a fresh runtime identity. The store assigns its layout and
// tabCount when inserting it. Resolve any profile later, on each connection.
export function tabFromConnection (connection, id) {
  return { ...connection, id, status: statusMap.processing, pane: paneMap.terminal }
}

// Only a saved bookmark owns changes made through its tab. A form draft
// still carries its temporary srcId, without claiming bookmark ownership.
export function tabFromBookmark (bookmark, id, { batch, saved = true, sshSftpSplitView }) {
  const tab = tabFromConnection(deepCopy(bookmark), id)
  if (saved) tab.from = 'bookmarks'
  tab.srcId = bookmark.id
  if (sshSftpSplitView !== undefined) tab.sshSftpSplitView = sshSftpSplitView
  tab.batch = batch
  return tab
}

// A reload retains nested references while a duplicate supplies a deep copy.
// Only the newly captured screen belongs to the replacement session.
export function reopenTab (tab, changes, reloadState) {
  const next = { ...tab, ...changes }
  delete next._reloadState
  delete next.keepaliveEnabled
  delete next.sshTunnelResults
  delete next.oscTitle
  if (reloadState) next._reloadState = reloadState
  return next
}
