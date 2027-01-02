/**
 * Base class for file transfer clients (zmodem, trzsz, etc.)
 * Provides common functionality for UI interactions and server communication
 */

import { chooseSaveDirectory } from '../../common/choose-save-folder.ts'
import { openDialog } from '../../services/dialogs.ts'
import { checkWritableDirectory } from '../../common/check-writable-directory.ts'
import { getLocalFileInfo } from '../sftp/file-read.ts'
import { isAbsoluteLocalPath } from './local-path-links.ts'
import { isWin } from '../../common/platform.ts'
import type { Selection as McpSelection } from '../../store/mcp-zmodem'
import type { OpenDialogOptions, OpenDialogResult } from '../../types/platform'
import type { TerminalSocket } from '../../types/socket'
import type { CurrentTransfer, TransferEvent, TransferHost } from '../../types/terminal-transfer'

declare global {
  export interface Window {
    _apiControlSelectFile?: string | string[]
    _apiControlSelectFolder?: string
  }
}

interface FileSelectOptions {
  directory?: boolean
  multiple?: boolean
  title?: string
  message?: string
}

interface ProgressOptions {
  name: string
  size: number | null
  transferred: number
  speed: number
  isComplete?: boolean
  formatSize?(bytes: number): string
}

type ReceiveRequest = { directory?: string, allowedNames?: string[] }
type SelectedFile = Awaited<ReturnType<typeof getLocalFileInfo>> & { filePath: string }
type TransferCommand =
  | { event: 'cancel' | 'start-send' | 'start-receive', receiveId?: string }
  | { event: 'set-save-path', path: string, name?: string, allowedNames?: string[], receiveId?: string }
  | { event: 'send-files', files: SelectedFile[] }

/**
 * TransferClientBase class - abstract base for file transfer protocols
 */
export class TransferClientBase<ServerEvent extends { event: string } = TransferEvent, Size extends number | null = number> {
  declare terminal: TransferHost | null
  declare socket: TerminalSocket | null
  declare sendControl?: TransferHost['sendControl']
  declare isActive: boolean
  declare currentTransfer: CurrentTransfer<Size> | null
  declare savePath: string | null
  declare messageHandler: ((event: MessageEvent<unknown>) => void) | null
  declare _prevProgressRows: number
  declare pendingReceive?: ReceiveRequest | null
  declare pendingMcpSelection?: McpSelection | null
  declare mcpSelectionTimer?: ReturnType<typeof setTimeout>
  declare stopWatchingMcpPrompt?: () => void

  constructor (terminal: TransferHost) {
    this.terminal = terminal
    this.socket = null
    this.isActive = false
    this.currentTransfer = null
    this.savePath = null
    this.messageHandler = null
    this._prevProgressRows = 0
  }

  /**
   * Initialize client with socket
   * @param {WebSocket} socket - WebSocket connection
   */
  init (socket: TerminalSocket) {
    this.socket = socket
    // Capture the original sender for this socket. The pane can reconnect,
    // and its ordinary socket.send also broadcasts keyboard input.
    this.sendControl = this.terminal?.sendControl
    socket.addEventListener('close', this.onSocketClose)
    this.setupMessageHandler()
  }

  private onSocketClose = (event: Event) => {
    // A disconnected pane can stay mounted with no further prompt or events.
    if (event.target === this.socket) this.destroy()
  }

  /**
   * Setup message handler for events from server
   * Should be overridden by subclass
   */
  setupMessageHandler () {
    if (!this.socket) return

    this.messageHandler = (event) => {
      if (typeof event.data === 'string') {
        try {
          const msg: ServerEvent & { action: string } = JSON.parse(event.data)
          if (msg.action === this.getActionName()) {
            this.handleServerEvent(msg)
          }
        } catch (e) {
          // Not JSON, ignore
        }
      }
    }
    this.socket.addEventListener('message', this.messageHandler)
  }

  /**
   * Get the action name for this protocol
   * Should be overridden by subclass
   * @returns {string}
   */
  getActionName (): string {
    throw new Error('getActionName must be implemented by subclass')
  }

  /**
   * Handle server events
   * Should be overridden by subclass
   * @param {Object} msg - Message from server
   */
  handleServerEvent (msg: ServerEvent) {
    throw new Error('handleServerEvent must be implemented by subclass')
  }

  /**
   * Send message to server
   * @param {Object} msg - Message to send
   */
  sendToServer (msg: TransferCommand) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      const data = JSON.stringify({
        action: this.getActionName(),
        ...msg
      })
      if (this.sendControl) this.sendControl(data)
      else this.socket.send(data)
    }
  }

  /**
   * Write text to terminal
   * @param {string} text - Text to write
   */
  writeToTerminal (text: string) {
    if (this.terminal && this.terminal.term) {
      this.terminal.term.write(text)
    }
  }

  /**
   * Write banner to terminal
   * @param {string} type - 'RECEIVE' or 'SEND'
   * @param {string} protocolName - Protocol name for display
   */
  writeBanner (type: 'RECEIVE' | 'SEND', protocolName?: string | null) {
    const border = '='.repeat(50)
    this.writeToTerminal(`\r\n${border}\r\n`)
    if (protocolName) {
      this.writeToTerminal(`\x1b[33m\x1b[1m${protocolName}\x1b[0m\r\n`)
      this.writeToTerminal(`${border}\r\n\r\n`)
    }
    this.writeToTerminal(`\x1b[32m\x1b[1m${this.getProtocolDisplayName()}::${type}::START\x1b[0m\r\n`)
  }

  /**
   * Write progress bar to terminal
   * @param {Object} options - Progress options
   * @param {string} options.name - File name
   * @param {number|null} options.size - Total size in bytes, or null if unknown
   * @param {number} options.transferred - Transferred bytes
   * @param {number} options.speed - Transfer speed in bytes/s
   * @param {boolean} options.isComplete - Whether transfer is complete
   * @param {Function} options.formatSize - Function to format size
   * @returns {string} The progress string written to terminal
   */
  writeProgressBar ({ name, size, transferred, speed, isComplete = false, formatSize = String }: ProgressOptions) {
    const percent = size !== null && size > 0 ? Math.floor(transferred * 100 / size) : 100
    const barWidth = 30
    const filledWidth = Math.floor(percent / 100 * barWidth)
    const emptyWidth = barWidth - filledWidth

    const bar = '\x1b[32m' + '\u2588'.repeat(filledWidth) + '\x1b[90m' + '\u2591'.repeat(emptyWidth) + '\x1b[0m'

    const sizeStr = size === null
      ? formatSize(transferred)
      : `${formatSize(transferred)}/${formatSize(size)}`
    const meter = size === null ? '' : `${percent}% ${bar} `
    const speedStr = speed > 0 ? `, ${formatSize(speed)}/s` : ''
    const doneStr = isComplete ? ' \x1b[32m\x1b[1m[DONE]\x1b[0m' : ''

    const str = `\x1b[32m${name}\x1b[0m: ${meter}${sizeStr}${speedStr}${doneStr}`

    // Calculate visible length (no ANSI codes) to detect line wrapping
    const meterWidth = meter ? String(percent).length + barWidth + 3 : 0
    const visibleLen = name.length + 2 + meterWidth + sizeStr.length + speedStr.length + (isComplete ? 7 : 0)
    const cols = this.terminal?.term?.cols || 80
    const currentRows = Math.max(1, Math.ceil(visibleLen / cols))

    // Move cursor back up to the start of the previous progress block, then
    // erase everything from there to end-of-display so wrapped lines are gone.
    let clearSeq = '\r'
    for (let i = 0; i < this._prevProgressRows; i++) {
      clearSeq += '\x1b[A' // cursor up one row
    }
    clearSeq += '\x1b[J' // erase from cursor to end of display

    this._prevProgressRows = currentRows - 1
    this.writeToTerminal(clearSeq + str + '\r')
    return str
  }

  /**
   * Get protocol display name
   * Should be overridden by subclass
   * @returns {string}
   */
  getProtocolDisplayName () {
    return 'TRANSFER'
  }

  /**
   * Handle session end
   */
  onSessionEnd () {
    this.pendingReceive = null
    this.clearMcpSelection()
    this.isActive = false
    this.currentTransfer = null
    this.savePath = null
    if (this.terminal && this.terminal.term) {
      this.terminal.term.focus()
      this.terminal.term.write('\r\n')
    }
  }

  // Keep automatic selections on the specific terminal and protocol that
  // requested them. A missing remote binary may never start a handshake.
  setMcpSelection (selection: McpSelection, commandFinished?: () => boolean) {
    this.clearMcpSelection()
    this.pendingMcpSelection = selection
    if ('saveFolder' in selection && selection.allowedNames) {
      // A slow sz/tsz must never fall back to the global folder on a timer.
      // A fresh shell integration prompt also works when the row wraps after
      // a resize. Shells without integration need the rendered prompt check.
      const release = () => {
        if (this.pendingMcpSelection === selection) this.clearMcpSelection()
      }
      const offPrompt = this.terminal?.cmdAddon?.onPrompt(release)
      const parsed = commandFinished && this.terminal?.term?.onWriteParsed(() => {
        // Let the prompt tracker finish capturing this row first.
        queueMicrotask(() => {
          if (this.pendingMcpSelection === selection && commandFinished()) release()
        })
      })
      this.stopWatchingMcpPrompt = () => {
        offPrompt?.()
        parsed?.dispose()
      }
      return
    }
    this.mcpSelectionTimer = setTimeout(() => this.clearMcpSelection(), 30000)
  }

  clearMcpSelection () {
    clearTimeout(this.mcpSelectionTimer)
    this.stopWatchingMcpPrompt?.()
    this.stopWatchingMcpPrompt = undefined
    this.pendingMcpSelection = null
  }

  /**
   * Open file select dialog
   * Supports window._apiControlSelectFile for e2e testing
   * Set window._apiControlSelectFile = ['/path/to/file1', '/path/to/file2'] to bypass native dialog
   * @param {Object} options - Options for file selection
   * @returns {Promise<Array>} - Selected files
   */
  openFileSelect = async (options: FileSelectOptions = {}) => {
    const {
      directory = false,
      multiple = true,
      title = 'Choose some files to send',
      message = 'Choose some files to send'
    } = options

    const selection = this.pendingMcpSelection
    let files: OpenDialogResult = selection && 'files' in selection ? selection.files : undefined
    this.clearMcpSelection()
    if (!files && window._apiControlSelectFile) {
      files = Array.isArray(window._apiControlSelectFile)
        ? window._apiControlSelectFile
        : [window._apiControlSelectFile]
      delete window._apiControlSelectFile
    } else if (!files) {
      const properties: OpenDialogOptions['properties'] = [
        directory ? 'openDirectory' : 'openFile',
        ...(multiple ? ['multiSelections' as const] : []),
        'showHiddenFiles',
        'noResolveAliases',
        'treatPackageAsDirectory',
        'dontAddToRecent'
      ]
      files = await openDialog({
        title,
        message,
        properties,
        noBrowserTransfer: true
      }).catch(() => undefined)
    }

    if (!Array.isArray(files) || !files.length) {
      return null
    }

    const r: SelectedFile[] = []
    try {
      for (const filePath of files) {
        const stat = await getLocalFileInfo(filePath)
        r.push({ ...stat, filePath, path: filePath })
      }
      return r
    } catch (error) {
      // A file can disappear during confirmation or the protocol handshake.
      // Let each protocol run its ordinary cancellation and reset path.
      window.store.onError(error)
      return null
    }
  }

  // XMODEM overrides this with a synchronous acknowledgement.
  onReceiveStart (receiveId?: string, banner?: string): void | Promise<void> {
    return this.startDownload(receiveId, banner)
  }

  // Read the current global folder for each sz or tsz download, even on existing tabs.
  private async startDownload (receiveId?: string, banner?: string) {
    this.isActive = true
    this.writeBanner('RECEIVE', banner)

    // The folder check or picker may outlive this transfer and even its successor.
    const request: ReceiveRequest = { directory: window.store.config.terminalDownloadDirectory }
    this.pendingReceive = request
    const savePath = await this.openSaveFolderSelect(request)
    if (request !== this.pendingReceive) return
    this.pendingReceive = null
    const reply = receiveId ? { receiveId } : {}
    if (!savePath) {
      this.sendToServer({ event: 'cancel', ...reply })
      this.onSessionEnd()
      return
    }
    this.savePath = savePath
    this.sendToServer({
      event: 'set-save-path',
      ...reply,
      path: savePath,
      ...(Array.isArray(request.allowedNames) ? { allowedNames: request.allowedNames } : {})
    })
  }

  /**
   * Open save folder select dialog
   * Supports window._apiControlSelectFolder for e2e testing
   * Set window._apiControlSelectFolder = '/path/to/folder' to bypass native dialog
   * @param {{directory: string}} [request] - Current sz/tsz receive request
   * @returns {Promise<string>} - Selected folder path
   */
  openSaveFolderSelect = async (request?: ReceiveRequest) => {
    const selection = this.pendingMcpSelection
    const saveFolder = selection && 'saveFolder' in selection ? selection.saveFolder : undefined
    if (request && saveFolder && selection && 'allowedNames' in selection && Array.isArray(selection.allowedNames)) {
      request.allowedNames = selection.allowedNames
    }
    this.clearMcpSelection()
    if (saveFolder) return saveFolder
    if (window._apiControlSelectFolder) {
      const folder = window._apiControlSelectFolder
      delete window._apiControlSelectFolder
      return folder
    }

    let directory = request?.directory
    // A typed UNC path may use forward slashes, unlike a native picker result.
    if (isWin && typeof directory === 'string') directory = directory.replace(/\//g, '\\')
    if (directory && isAbsoluteLocalPath(directory, { isWin })) {
      try {
        await checkWritableDirectory(directory)
        return directory
      } catch {
        // If the configured folder is no longer accessible, ask where to save.
        if (request !== this.pendingReceive) return null
      }
    }

    // Last saved path is remembered by chooseSaveDirectory in localStorage
    const savePath = await chooseSaveDirectory({
      noBrowserTransfer: true
    }).catch(() => undefined)

    return savePath || null
  }

  /**
   * Cancel ongoing transfer
   */
  cancel () {
    if (!this.isActive) return
    this.writeToTerminal(`\r\n\x1b[33m\x1b[1m${this.getProtocolDisplayName()} transfer cancelled by user\x1b[0m\r\n`)
    this.sendToServer({
      event: 'cancel'
    })
    this.onSessionEnd()
  }

  /**
   * Clean up resources
   */
  destroy () {
    this.pendingReceive = null
    this.clearMcpSelection()
    this.sendControl = undefined
    if (this.socket && this.messageHandler) {
      this.socket.removeEventListener('close', this.onSocketClose)
      this.socket.removeEventListener('message', this.messageHandler)
      this.messageHandler = null
    }
    this.isActive = false
    this.currentTransfer = null
    this.savePath = null
    this.socket = null
    this.terminal = null
  }
}

export default TransferClientBase
