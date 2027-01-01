import { transferRefId, type FileTransfer, type TransferFile, type TransferDecision } from '../../models/transfer.ts'
import type { DataId, Identified } from '../../common/bookmark-types'
import type { ImportProgressModal } from '../../common/import-task'
import type { ChatPanel } from '../../store/ai-chat'
import type TerminalCmdSuggestions from '../terminal/terminal-command-dropdown'
import type TermSearch from '../terminal/term-search'
import type { StoreConfig } from '../../types/platform'
import type { StoreTab } from '../../store/init-state'
import type { McpTerminalRef } from '../../store/mcp-activity'
import type { SftpPane } from '../../store/mcp-sftp'
import type { TransferTerminal } from '../../store/mcp-zmodem'
import type { InfoTerminal } from '../../store/panels'
import type { FilePane, TerminalPane } from '../../store/tab-move'
import type { PendingTabMove } from '../../types/tab-move'
import type Term from '../terminal/terminal'
import type { ConfirmAgentTool } from '../ai/agent-approval'
import type BatchOpRunner from '../batch-op/batch-op-runner'
import type { BatchOpLogsHandle } from '../batch-op/batch-op-logs'
import type BookmarkFromHistoryModal from '../bookmark-form/bookmark-from-history-modal'
import type ConfirmModalStore from '../file-transfer/conflict-resolve'
import type Remote2RemoteHandlers from '../file-transfer/remote2remote-handlers'
import type Queue from '../file-transfer/transfer-queue'
import type TextEditor from '../text-editor/text-editor'
import type FileRef from '../sftp/file-item'
import type FileMode from '../sftp/file-info-modal'
import type FileCompareModal from '../sftp/file-compare-modal'
import type TerminalInfoBase from '../terminal-info/base'
import type { PromptSession } from '../terminal/idle-shell'
import type { TerminalViewPane } from '../footer/terminal-view-button'
import type { ConfirmTransfer } from '../setting-sync/transfer-confirmation'

// The store only needs the public actions on a mounted component. Keep these
// dependencies type-only so looking up a ref never loads a lazy screen.
type TerminalRef = Pick<Term, 'setState' | 'socket' | 'sendControl' | 'toggleKeepalive' | 'exitGracefully' | 'toggleSearch' | 'openContextMenuAtPoint'> & TerminalPane & McpTerminalRef & TransferTerminal & InfoTerminal & TerminalViewPane & PromptSession & {
  props: { config: Pick<StoreConfig, 'backspaceMode'> }
  showPendingPasswordSuggestions(): void
  getCurrentInput(): string
  setCurrentInput(input: string): void
  releaseSearchViewport?: ((resume?: boolean) => void) | null
  searchAddon?: { clearDecorations(): void } | null
  searchPrev(input: string, options: typeof window.store.termSearchOptions): void
  searchNext(input: string, options: typeof window.store.termSearchOptions): void
  isLocal(): boolean
  pid?: string
  startupQueue: { getLocalExec(): { shell: string, args: unknown } }
  cd(path: string): void
  cmdAddon?: { getCwd(): string, hasShellIntegration(): boolean } | null
  switchEncoding(encode: string): void
  sshShareToken?: string | null
  getReloadState?(): StoreTab['_reloadState']
  refreshTriggers?(): void
  zoom(delta: number): void
  handleKeyboardEvent(event: globalThis.KeyboardEvent | globalThis.WheelEvent): void
}

type FileSide = FileTransfer['typeFrom']
type DirectoryListing = Promise<readonly (TransferFile & { name: string })[] | undefined>
type SftpRef = FilePane & SftpPane & {
  connection?: Promise<FilePane['sftp']> | null
  initData(terminalId: string, port?: number, session?: import('../../types/socket').FileSession): void
  type?: string
  terminalId?: string
  forgetRemovedFiles(files: readonly { path: string, name: string }[]): void
  localList(returnList: true, path: string): DirectoryListing
  remoteList(returnList: true, path: string): DirectoryListing
  isActive(): boolean
  onDelete?: boolean
  movingSelection: boolean
  handleTypeToFilter(event: globalThis.KeyboardEvent): boolean
  getShortcutTarget(preferredType?: FileSide): FileSide
  selectAll(type: FileSide, event: globalThis.KeyboardEvent): void
  selectNext(type: FileSide): void
  selectPrev(type: FileSide): void
  delFiles(type: FileSide): void
  enter(type: FileSide, event: globalThis.KeyboardEvent): void
  doCopy(type: FileSide, event: globalThis.KeyboardEvent): void
  doCut(type: FileSide, event: globalThis.KeyboardEvent): void
  doPaste(type: FileSide, event: globalThis.KeyboardEvent): void
  onGoto(type: FileSide): void
  focusFilter(): void
  updateCwd(): void
  remoteListDebounce(): void
  localListDebounce(): void
}

interface TabRef {
  props: { tab: StoreTab }
}

interface TransferRef {
  props: { transfer: FileTransfer }
  resolvePolicy?: TransferDecision
  onDecision(policy: TransferDecision): void
}

interface StaticRefs {
  // Other JS panels still register their own values. An unrecognized key
  // or an iteration over the entire map requires narrowing at the caller.
  [key: string]: unknown
  'bookmarks-scroll-position': number
  'bookmark-from-history-modal': Pick<BookmarkFromHistoryModal, 'show'>
  'file-modal': Pick<FileMode, 'showFileInfoModal' | 'showFileModeModal'>
  'file-compare-modal': Pick<FileCompareModal, 'showFileCompareModal'>
  AIChat: ChatPanel
  agentApproval: ConfirmAgentTool
  CmdHistory: { openPopover(): void }
  upgrade: { appUpdateCheck(manual?: boolean): void }
  'transfer-queue': Pick<Queue, 'addToQueue'>
  'transfer-conflict': Pick<ConfirmModalStore, 'addConflict'>
  'remote2remote-handlers': Pick<Remote2RemoteHandlers, 'onStepEnd' | 'onRemote2RemoteDrop'>
  'text-editor': Pick<TextEditor, 'state' | 'openEditor' | 'editWithSystemEditorDone' | 'setStateProxy'>
  'import-progress': ImportProgressModal
  'unix-timestamp-tooltip': { onSelection(text: string): void }
  'terminal-suggestions': Pick<TerminalCmdSuggestions, 'state' | 'openSuggestions' | 'openPasswordSuggestions' | 'closeSuggestions' | 'getAiSuggestions'>
  'term-search': Pick<TermSearch, 'next' | 'close' | 'clearSearch' | 'toggleSearch'>
  'batch-op-runner': Pick<BatchOpRunner, 'currentTabId' | 'status' | 'runBatchOpFromFile' | 'reset' | 'executeWorkflow'>
  'batch-op-logs': BatchOpLogsHandle
  unencryptedTransferConfirmation: ConfirmTransfer
  [key: `oldState-${string}`]: readonly Identified[]
}

type InfoRef = Pick<TerminalInfoBase, 'setState'>

interface ComponentRefs {
  [key: `term-${string}`]: TerminalRef | InfoRef
  [key: `sftp-${string}`]: SftpRef
  [key: `tab-bar-${number}`]: { getSortedTabs(): StoreTab[] }
  [key: `remote-viewer-${string}`]: object
  [key: `file-${string}`]: FileRef
}

// Each window owns its live maps. Reads must use the latest map even if it
// was replaced after this module initialized.
interface Registries {
  refs: ComponentRefs
  refsStatic: StaticRefs
  refsTransfers: Record<string, TransferRef>
  refsTabs: Record<string, TabRef>
  filesRef: Record<string, FileRef>
}

type Keys<Name extends keyof Registries> = keyof Registries[Name] & string
type Value<Name extends keyof Registries> = Registries[Name][Keys<Name>]
// Match the longer prefix first so an info panel can never be supplied
// where the caller expects a terminal.
type Instance<Name extends keyof Registries, Key extends Keys<Name>> = Registries[Name][Key] & (
  Name extends 'refs'
    ? Key extends `term-info-${string}` ? InfoRef : Key extends `term-${string}` ? TerminalRef : unknown
    : unknown
)
type RefMaps = { [Name in keyof Registries]: Map<string, Value<Name>> }

declare global {
  export interface Window extends RefMaps {}
}

window.refs = new Map()
window.refsStatic = new Map()
window.refsTransfers = new Map()
window.refsTabs = new Map()
window.filesRef = new Map()

class Ref<Name extends keyof Registries> {
  declare key: Name

  constructor (key: Name) {
    this.key = key
  }

  add<Key extends Keys<Name>> (key: Key, inst: Instance<Name, Key>) {
    (window as RefMaps)[this.key].set(key, inst)
  }

  get<Key extends Keys<Name>> (key: Key) {
    return (window as RefMaps)[this.key].get(key) as Instance<Name, Key> | undefined
  }

  forEach (callback: Parameters<Map<string, Value<Name>>['forEach']>[0]) {
    (window as RefMaps)[this.key].forEach(callback)
  }

  entries () {
    return (window as RefMaps)[this.key].entries()
  }

  remove (key: Keys<Name>) {
    (window as RefMaps)[this.key].delete(key)
  }
}

class TabsRef extends Ref<'refsTabs'> {
  declare addCounts: Map<string, number>

  constructor (key: 'refsTabs') {
    super(key)
    // Map to track add count for each key: key -> number
    this.addCounts = new Map()
  }

  add (key: string, inst: TabRef) {
    // Increment add count
    const currentCount = this.addCounts.get(key) || 0
    this.addCounts.set(key, currentCount + 1)

    // Add/update the ref
    window[this.key].set(key, inst)
  }

  remove (key: string) {
    const currentCount = this.addCounts.get(key) || 0

    if (currentCount <= 0) {
      return
    }

    const newCount = currentCount - 1
    if (newCount === 0) {
      window[this.key].delete(key)
      this.addCounts.delete(key)
    } else {
      this.addCounts.set(key, newCount)
    }
  }
}

// A one-use request keyed by the live tab object. History, restored tabs,
// ordinary duplicates and reloads never inherit a connection capability.
export const sharedSshRequests = new WeakMap<StoreTab, { pid: string, token: string }>()
export const pendingTabMoves = new WeakMap<StoreTab, PendingTabMove>()

export const refs = new Ref('refs')
export const refsTransfers = new Ref('refsTransfers')
export const refsStatic = new Ref('refsStatic')
export const refsTabs = new TabsRef('refsTabs')
export const filesRef = new Ref('filesRef')

// Resolve at the point of use. A tab or row can remount under the same ID.
export function getTerminalRef (tabId: DataId) {
  return refs.get(`term-${tabId}`)
}

export function getTerminalInfoRef (tabId: string) {
  return refs.get(`term-info-${tabId}`)
}

export function getSftpRef (tabId: DataId) {
  return refs.get(`sftp-${tabId}`)
}

export function getRemoteViewerRef (tabId: string) {
  return refs.get(`remote-viewer-${tabId}`)
}

export function getTabRef (tabId: string) {
  return refsTabs.get('tab-' + tabId)
}

export function getTabBarRef (batch: number) {
  return refs.get(`tab-bar-${batch}`)
}

export function getTransferRef<T extends Identified> (transfer: T & { transferBatch?: DataId }) {
  return refsTransfers.get(transferRefId(transfer))
}

export function getFileRef (fileId: DataId) {
  return filesRef.get(`file-${fileId}`)
}
