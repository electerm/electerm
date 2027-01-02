import type { Side, TransferFile } from '../models/transfer'
import type { SftpCommands } from './sftp'

// Unlike queued transfers, a file in a pane always has a literal location.
export interface PaneFile extends TransferFile {
  type: Side
  path: string
  name: string
}

export interface CopiedRemoteFiles {
  text: string
  route?: string
  files: (PaneFile & { tabId: string })[]
}

type Attributes = Pick<ReturnType<SftpCommands['list']>[number], 'owner' | 'group' | 'accessTime'>

export interface DirectoryFile extends PaneFile, Attributes {
  id: string
  isDirectory: boolean
  isSymbol?: boolean
  isParent?: boolean
  isEditing?: boolean
  isEmpty?: boolean
  nameTemp?: string
  modifyTimeSortKey?: number
  ext?: string
}

// A refresh replaces the row IDs. The selection object itself identifies
// which pending move or restoration still belongs to this listing.
export interface DirectoryState extends Record<Side, DirectoryFile[]>,
  Record<`${Side}Path` | `${Side}Keyword`, string>,
  Record<`${Side}FileTree`, Map<string, DirectoryFile>> {
  selectedType: Side | ''
  selectedFiles: Set<string>
  lastClickedFile: DirectoryFile | { type: Side, id?: never, name?: never } | null
  searchType: Side | null
  remoteShowHiddenFile: boolean
  remoteCursor?: string | null
  remoteExplicitSort?: boolean
  remoteServerOrder?: boolean
  remoteRestore?: { selection: Set<string>, names: Set<string>, reveal: boolean } | null
}

export type DirectoryUpdate = Partial<DirectoryState &
  Record<`${Side}PathTemp`, string> &
  Record<`${Side}Reveal`, DirectoryFile | false> &
  Record<`${Side}Draft`, null> & {
    inited: boolean
    remoteReading: boolean
    remotePageError: false
  }>
