import { typeMap } from '../../common/constants/transfer.ts'
import type { PageTask } from '../../types/sftp-pane'
import type { Side } from '../../models/transfer'
import type { DirectoryFile, DirectoryState, DirectoryUpdate } from '../../types/sftp-view'

interface ListingOptions {
  navigate?: boolean
  activate?: boolean
  paired?: { source: Side, localPath: string }
  item?: string | null
  cursor?: string | null
  keepOrder?: boolean
}

interface View {
  visit?: { item?: string | null }
  remoteOnly: boolean
  getFileList(type: Side, files: DirectoryFile[], keyword?: string, serverOrder?: boolean): DirectoryFile[]
  getSelectedFiles(): DirectoryFile[]
  buildTree(files: DirectoryFile[], type: Side, path: string): Map<string, DirectoryFile>
}

export interface RemotePage {
  remoteCursor: string
  added: DirectoryFile[]
  remotePath: string
  cursor: string | null
  serverOrder: boolean
  task: PageTask
}

// First page, refresh or navigation. Compute selection and the missing names
// together so a partial restoration is never exposed to keyboard actions.
export function directoryUpdate (
  state: DirectoryState, type: Side, path: string, files: DirectoryFile[], options: ListingOptions, view: View
) {
  const { navigate, activate, paired, item: requestedItem, cursor, keepOrder } = options
  const { visit, remoteOnly, getFileList, getSelectedFiles, buildTree } = view
  const pathKey = `${type}Path` as const
  const current = state[pathKey]
  const changed = current !== path
  const item = requestedItem ?? visit?.item
  const update: DirectoryUpdate = {
    [type]: files,
    [`${type}FileTree`]: buildTree(files, type, path),
    [`${type}Draft`]: null,
    [pathKey]: path,
    inited: true
  }
  if (type === typeMap.remote) {
    // Preserve a user-requested global sort on refresh or retry. A new
    // directory starts in server order so it can be browsed immediately.
    const remoteExplicitSort = !changed && state.remoteExplicitSort
    Object.assign(update, {
      remoteCursor: cursor,
      remoteExplicitSort,
      remoteRestore: null,
      remoteServerOrder: !!(cursor || keepOrder) && !remoteExplicitSort,
      remoteReading: false,
      remotePageError: false
    })
  }
  if (changed || navigate) {
    update[`${pathKey}Temp`] = path
    // Find may already be in use while the first listing is loading.
    if (current) {
      update[`${type}Keyword`] = ''
      if (state.searchType === type) update.searchType = null
    }
  }
  const visible = getFileList(type, files, update[`${type}Keyword`], update.remoteServerOrder)
  const replace = !!((current && changed) || requestedItem)
  const missingItem = item && !files.some(file => file.name === item)
  const restore = new Set<string>()
  let restoreNames: Set<string> | undefined
  let reveal = replace
  // A local history request can finish after its pane was hidden.
  if (replace && !(type === typeMap.local && remoteOnly)) {
    const ownsSelection = paired ? paired.source === type : state.selectedType === type
    const file = (activate || ownsSelection) && visible.find(file => file.name === item)
    if (cursor && missingItem && (activate || ownsSelection)) restore.add(item)
    // A requested history item can be several pages away. Route shortcuts
    // to this pane immediately while its selection is being restored.
    if (file || ownsSelection || restore.size) {
      update.selectedFiles = new Set(file ? [file.id] : [])
      update.selectedType = type
      update.lastClickedFile = file || { type }
    }
    update[`${type}Reveal`] = file
  } else if (state.selectedType === type) {
    // Listings get fresh IDs on refresh. Keep only surviving selections.
    const pending = state.remoteRestore
    const recovering = type === typeMap.remote && pending?.selection === state.selectedFiles
    reveal = recovering && pending.reveal
    const names = recovering
      ? pending.names
      : new Set(getSelectedFiles().map(f => f.name))
    const selected = visible.filter(file => names.has(file.name))
    if (cursor) {
      restoreNames = names
      for (const name of names) restore.add(name)
      for (const file of files) restore.delete(file.name)
    }
    update.selectedFiles = new Set(selected.map(file => file.id))
    const anchor = recovering ? item : state.lastClickedFile?.name
    update.lastClickedFile = selected.find(f => f.name === anchor) || selected[0] || { type }
    if (reveal && !restore.size && selected.length) update.remoteReveal = update.lastClickedFile
  }
  if (restore.size) {
    // Keep the full set of names for retry, but expose no actionable
    // subset until the remaining names are found or we reach EOF.
    update.selectedFiles = new Set()
    update.lastClickedFile = { type }
    // Explicit history navigation reveals the target. Ordinary refreshes
    // restore selection without scrolling away from the current viewport.
    update.remoteRestore = { selection: update.selectedFiles, names: restoreNames || new Set(restore), reveal }
  }
  const remember = (changed && (current || !visit)) || (missingItem && !cursor)
  return { update, item, restore, remember, historyItem: missingItem && !cursor ? undefined : item }
}

export function appendRemotePage (
  state: DirectoryState, page: RemotePage, buildTree: View['buildTree'], getFileList: View['getFileList']
) {
  const { remoteCursor, added, remotePath, cursor, serverOrder, task } = page
  if (remoteCursor !== state.remoteCursor) return null
  const remote = state.remote.concat(added)
  const update: DirectoryUpdate = {
    remote,
    remoteCursor: cursor,
    remoteRestore: null,
    remoteServerOrder: serverOrder,
    remoteReading: false,
    remoteFileTree: buildTree(remote, typeMap.remote, remotePath)
  }
  if (task.select === state.selectedFiles) {
    update.selectedType = typeMap.remote
    const visible = getFileList(typeMap.remote, remote, state.remoteKeyword, false)
    update.selectedFiles = new Set(visible.map(f => f.id))
    // Preserve the anchor for Shift-click even if sorting moved it.
    const anchor = state.lastClickedFile?.id
    if (anchor === undefined || !update.selectedFiles.has(anchor)) {
      update.lastClickedFile = visible[0] || { type: typeMap.remote }
    }
  } else if (state.remoteRestore?.selection === state.selectedFiles) {
    const { names } = state.remoteRestore
    const visible = getFileList(typeMap.remote, remote, state.remoteKeyword, serverOrder)
      .filter(f => names.has(f.name))
    if (visible.length) {
      update.selectedType = typeMap.remote
      update.selectedFiles = new Set(visible.map(file => file.id))
      update.lastClickedFile = visible.find(f => f.name === task.item) || visible[0]
      if (state.remoteRestore.reveal) update.remoteReveal = update.lastClickedFile
    }
  }
  return update
}

export function resolvedLinks (
  state: DirectoryState, path: string, links: ReadonlyMap<DirectoryFile, DirectoryFile | null>, buildTree: View['buildTree']
) {
  // Other pages can arrive while stat is pending. Only replace the exact
  // entries from this batch, never a later listing of the same path.
  if (state.remotePath !== path) return null
  const remote = state.remote.map(f => links.has(f) ? links.get(f) : f).filter(file => !!file)
  const remoteFileTree = buildTree(remote, typeMap.remote, path)
  const update: DirectoryUpdate = { remote, remoteFileTree }
  if (state.selectedType === typeMap.remote && remote.length < state.remote.length) {
    const selectedFiles = new Set([...state.selectedFiles].filter(id => remoteFileTree.has(id)))
    if (selectedFiles.size !== state.selectedFiles.size) {
      update.selectedFiles = selectedFiles
      const anchor = state.lastClickedFile?.id
      if (anchor === undefined || !selectedFiles.has(anchor)) {
        const first = selectedFiles.values().next().value
        update.lastClickedFile = (first !== undefined && remoteFileTree.get(first)) || { type: typeMap.remote }
      }
    }
  }
  return update
}

export function removedSelection (state: DirectoryState, path: string, removed: ReadonlySet<string>) {
  if (state.remotePath !== path || state.selectedType !== typeMap.remote) return null
  // A cross-page refresh holds the selection by name until every
  // selected row has arrived. Its visible selection is still empty.
  const pending = state.remoteRestore
  if (pending?.selection === state.selectedFiles) {
    const names = new Set(pending.names)
    for (const name of removed) names.delete(name)
    return { remoteRestore: names.size ? { ...pending, names } : null }
  }
  const selectedFiles = new Set(state.selectedFiles)
  for (const id of selectedFiles) {
    const file = state.remoteFileTree.get(id)
    if (file && removed.has(file.name)) selectedFiles.delete(id)
  }
  return selectedFiles.size === state.selectedFiles.size ? null : { selectedFiles }
}
