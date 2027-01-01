import type { FileTransfer, Side } from '../models/transfer'
import type { StoreTab } from '../store/init-state'
import type { StoreConfig } from './platform'
import type { SftpCommands } from './sftp'
import type { DirectoryFile, DirectoryState } from './sftp-view'

export interface PaneProps {
  id?: string
  tab: StoreTab
  config: Partial<StoreConfig>
  currentBatchTabId?: string
  sessionOptions?: Parameters<SftpCommands['connect']>[0] | null
  fileOperation?: FileTransfer['operation']
  width: number
  height: number
  isFtp?: boolean
  pid?: string
  pane?: string
  cwd?: string
  sftpPathFollowSsh?: boolean
  sshSftpSplitView?: boolean
  hideLocal?: boolean
  editTab(id: string, update: Partial<StoreTab>): void
}

export interface SelectionMove {
  selection: Set<string>
  step: 1 | -1
  waitFor?: DirectoryFile
}

// The same read can be upgraded by scrolling, sorting or a keyboard action.
// A retry carries only the actions that still own the selection.
export interface PageTask {
  expand?: boolean
  select?: Set<string>
  move?: SelectionMove | null
  restore?: Set<string>
  item?: string | null
  selection?: Set<string>
}

export interface PaneState extends DirectoryState,
  Record<`${Side}Loading` | `${Side}ShowHiddenFile`, boolean>,
  Record<`${Side}PathTemp` | `sortProp.${Side}` | `sortDirection.${Side}`, string>,
  Record<`${Side}GidTree` | `${Side}UidTree`, Record<string, string>>,
  Record<`${Side}Draft`, DirectoryFile | null>,
  Partial<Record<`${Side}Reveal`, DirectoryFile | false>> {
  id: string
  ready: boolean
  inited: boolean
  synchronizedBrowsing: boolean
  loadingSftp: boolean
  remoteReading?: boolean
  remotePageError?: false | Pick<PageTask, 'expand' | 'select' | 'move'>
  onDrag?: boolean
  filesToConfirm?: DirectoryFile[]
}
