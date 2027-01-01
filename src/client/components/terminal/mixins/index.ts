import { Component } from 'react'
import type { BookmarkFormValues } from '../../../types/bookmark-form'
import type { StoreConfig, ClientStore } from '../../../types/platform'
import type { StartupHost } from '../../../types/terminal-startup'
import type { TerminalSnapshot } from '../../../types/tab-move'
import type { terminalSessionOptions } from '../../../models/session'
import type { TerminalSocket } from '../../../types/socket'
import type { TerminalTheme } from '../../../common/terminal-theme'
import type { StoreTab } from '../../../store/init-state'
import type Term from '../terminal'
import type { DisplayFields } from './term-init'
import type { SessionFields } from './term-socket'
import type { InteractionFields } from './term-touch'
import { shortcutHandlers } from '../../shortcuts/shortcut-handler.ts'
import { initMixin } from './term-init.ts'
import { resizeMixin } from './term-resize.ts'
import { themeMixin } from './term-theme.ts'
import { attachMixin } from './term-attach.ts'
import { socketMixin } from './term-socket.ts'
import { configMixin } from './term-config.tsx'
import { contextMenuMixin } from './term-context-menu.tsx'
import { viewPauseMixin } from './term-view-pause.ts'
import { contentMixin } from './term-content.ts'
import { logMixin } from './term-log.tsx'
import { touchMixin } from './term-touch.ts'
import { fileDropMixin } from './term-file-drop.ts'
import { suggestionsMixin } from './term-suggestions.ts'

export interface TerminalProps extends Pick<ClientStore, 'activeTabId'> {
  delTab(id: string): void
  reloadTab(tab: StoreTab): void
  editTab(id: string, update: Partial<StoreTab>): void
  tab: StartupHost['props']['tab'] & Pick<BookmarkFormValues,
  'closeSequence' | 'closeSequenceDelay' | 'fontFamily' | 'fontSize' | 'enableTerminalImage' | 'displayRaw'>
  config: Partial<StoreConfig> & Parameters<typeof terminalSessionOptions>[1]
  currentBatchTabId?: string
  pane: string
  width: number
  height: number
  left: number
  top: number
  fullscreen: boolean
  logName: string
  getMovePreferences(): TerminalSnapshot['preferences']
  sessionOptions?: Record<string, unknown> | null
  sftpPathFollowSsh: boolean
  setCwd(path: string): void
  themeConfig: TerminalTheme['themeConfig']
  broadcastInput: boolean
}

export type TerminalState = TerminalSnapshot['logging'] & {
  loading: boolean
  reattaching: boolean
  hasSelection: boolean
  viewPaused: boolean
  passType: string
  lines: string[]
  searchResults: number[]
  matchIndex: number
  totalLines: number
  reconnectCountdown: number | null
  sessionStopped: boolean
  terminalError: (Pick<StoreTab, 'from' | 'srcId'> & { message: string }) | null
  dropFileModalVisible: boolean
  droppedFiles: { path: string, isRemote?: boolean }[]
  fontSizeChanged: boolean
  selectTextVisible: boolean
  selectTextContent: string
}

// Keep the method set visible to type inference and shared across terminals.
// All mutable state belongs to the component instance in terminal.tsx.
const methods = {
  ...initMixin,
  ...resizeMixin,
  ...themeMixin,
  ...attachMixin,
  ...socketMixin,
  ...configMixin,
  ...contextMenuMixin,
  ...contentMixin,
  ...viewPauseMixin,
  ...logMixin,
  ...touchMixin,
  ...fileDropMixin,
  ...suggestionsMixin,
  ...shortcutHandlers
}

// Only methods passed as callbacks need their own stable, bound identity.
class TerminalBase extends Component<TerminalProps, TerminalState> {
  declare socket?: TerminalSocket | null
  declare onClose?: boolean

  // xterm, its addons, and the transport
  handleKeyboardEvent: OmitThisParameter<typeof methods.handleKeyboardEvent> = methods.handleKeyboardEvent.bind(this)
  onSearchResultsChange = methods.onSearchResultsChange.bind(this)
  onData = methods.onData.bind(this)
  onSelectionChange = methods.onSelectionChange.bind(this)
  onSelection = methods.onSelection.bind(this)
  onResizeTerminal = methods.onResizeTerminal.bind(this)
  onBufferChange = methods.onBufferChange.bind(this)
  webLinkHandler = methods.webLinkHandler.bind(this)
  handleUnexpectedWebglContextLoss = methods.handleUnexpectedWebglContextLoss.bind(this)
  oncloseSocket = methods.oncloseSocket.bind(this)
  onerrorSocket = methods.onerrorSocket.bind(this)

  // The footer passes these to useSyncExternalStore.
  subscribeViewPaused = methods.subscribeViewPaused.bind(this)
  isViewPaused = methods.isViewPaused.bind(this)

  // React props, refs and DOM event listeners
  onRightMouseDownCapture = methods.onRightMouseDownCapture.bind(this)
  onContextMenuInner = methods.onContextMenuInner.bind(this)
  onContextMenu = methods.onContextMenu.bind(this)
  onTouchStart = methods.onTouchStart.bind(this)
  onTouchMove = methods.onTouchMove.bind(this)
  onTouchEnd = methods.onTouchEnd.bind(this)
  cancelTouchGesture = methods.cancelTouchGesture.bind(this)
  onDrop = methods.onDrop.bind(this)
  handleDropFileAction = methods.handleDropFileAction.bind(this)
  handleDropFileModalCancel = methods.handleDropFileModalCancel.bind(this)
  handleResetFontSize = methods.handleResetFontSize.bind(this)
  mountPausedView = methods.mountPausedView.bind(this)
  closeNormalBuffer = methods.closeNormalBuffer.bind(this)
  handleEditBookmarkFromError = methods.handleEditBookmarkFromError.bind(this)
  handleReloadStoppedSession = methods.handleReloadStoppedSession.bind(this)
  handleCloseStoppedSession = methods.handleCloseStoppedSession.bind(this)
  handleSelectTextAll = methods.handleSelectTextAll.bind(this)
  handleSelectTextCopy = methods.handleSelectTextCopy.bind(this)
  handleSelectTextClose = methods.handleSelectTextClose.bind(this)
}

Object.assign(TerminalBase.prototype, methods)

type TerminalInstance = TerminalBase & typeof methods & DisplayFields & SessionFields & InteractionFields
export const TerminalComponent = TerminalBase as new (props: TerminalProps) => TerminalInstance
export type TerminalHost = Term
