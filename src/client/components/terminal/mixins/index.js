import { Component } from 'react'
import { shortcutHandlers } from '../../shortcuts/shortcut-handler.js'
import { initMixin } from './term-init.js'
import { resizeMixin } from './term-resize.js'
import { themeMixin } from './term-theme.js'
import { attachMixin } from './term-attach.js'
import { socketMixin } from './term-socket.js'
import { configMixin } from './term-config.jsx'
import { contextMenuMixin } from './term-context-menu.jsx'
import { viewPauseMixin } from './term-view-pause.js'
import { contentMixin } from './term-content.js'
import { logMixin } from './term-log.jsx'
import { touchMixin } from './term-touch.js'
import { fileDropMixin } from './term-file-drop.js'
import { suggestionsMixin } from './term-suggestions.js'

// Keep the method set visible to type inference and shared across terminals.
// All mutable state belongs to the component instance in terminal.jsx.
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
class TerminalBase extends Component {
  // xterm, its addons, and the transport
  handleKeyboardEvent = methods.handleKeyboardEvent.bind(this)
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

/** @typedef {TerminalBase & typeof methods} TerminalInstance */
export const TerminalComponent = /** @type {new (props: object) => TerminalInstance} */ (TerminalBase)
