/**
 * Zmodem client handler for web terminal
 * Handles UI interactions and communicates with server-side zmodem
 */

import { throttle } from 'lodash-es'
import { filesize } from 'filesize'
import { TransferClientBase } from './transfer-client-base.ts'
import { transferTypeMap } from '../../common/constants/transfer.ts'
import type { TransferHost, TransferProgress, ZmodemEvent } from '../../types/terminal-transfer'

/**
 * ZmodemClient class handles zmodem UI and client-side logic
 */
export class ZmodemClient extends TransferClientBase<ZmodemEvent> {
  declare transferStartTime: number

  constructor (terminal: TransferHost) {
    super(terminal)
    this.transferStartTime = 0
  }

  /**
   * Get the action name for this protocol
   * @returns {string}
   */
  getActionName () {
    return 'zmodem-event'
  }

  /**
   * Get protocol display name
   * @returns {string}
   */
  getProtocolDisplayName () {
    return 'ZMODEM'
  }

  /**
   * Handle server zmodem events
   * @param {Object} msg - Message from server
   */
  handleServerEvent (msg: ZmodemEvent) {
    const { event } = msg

    switch (event) {
      case 'receive-start':
        this.onReceiveStart(msg.receiveId)
        break
      case 'send-start':
        this.onSendStart()
        break
      case 'file-start':
        this.onFileStart(msg.name, msg.size)
        break
      case 'file-prepared':
        this.onFilePrepared(msg.name, msg.path, msg.size)
        break
      case 'progress':
        this.onProgress(msg)
        break
      case 'file-complete':
        this.onFileComplete(msg.name, msg.path)
        break
      case 'file-skipped':
        this.onFileSkipped(msg.name, msg.message)
        break
      case 'transfer-error':
      case 'session-timeout':
        this.writeToTerminal(`\r\n${msg.message}\r\n`)
        break
      case 'session-end':
        this.onSessionEnd()
        break
    }
  }

  /**
   * Handle receive session start
   */
  onReceiveStart (receiveId?: string) {
    return super.onReceiveStart(receiveId, 'Recommend use trzsz instead: https://github.com/trzsz/trzsz')
  }

  /**
   * Handle send session start
   */
  async onSendStart () {
    this.isActive = true
    this.writeBanner('SEND', 'Recommend use trzsz instead: https://github.com/trzsz/trzsz')

    // Ask user to select files
    const files = await this.openFileSelect()
    if (files && files.length > 0) {
      this.sendToServer({
        event: 'send-files',
        files
      })
    } else {
      // User cancelled, end session
      this.sendToServer({
        event: 'cancel'
      })
      this.onSessionEnd()
    }
  }

  /**
   * Handle file start event
   * @param {string} name - File name
   * @param {number} size - File size
   */
  onFileStart (name: string, size: number) {
    this.currentTransfer = {
      name,
      size,
      transferred: 0,
      type: this.savePath ? transferTypeMap.download : transferTypeMap.upload,
      path: null
    }
    this.transferStartTime = Date.now()
    this.writeProgress()
  }

  /**
   * Handle file prepared event (for receive)
   * @param {string} name - File name
   * @param {string} path - File path
   * @param {number} size - File size
   */
  onFilePrepared (name: string, path: string, size: number) {
    // Store the full path for display
    if (this.currentTransfer) {
      this.currentTransfer.path = path
    }
  }

  /**
   * Handle progress update
   * @param {Object} msg - Progress message
   */
  onProgress (msg: TransferProgress) {
    if (!this.currentTransfer) {
      this.currentTransfer = {
        name: msg.name,
        size: msg.size,
        transferred: 0,
        type: msg.type,
        path: msg.path || null
      }
      this.transferStartTime = Date.now()
    }

    this.currentTransfer.transferred = msg.transferred
    this.currentTransfer.serverSpeed = msg.speed // Use server's speed calculation
    this.currentTransfer.path = msg.path || this.currentTransfer.path
    this.writeProgress()
  }

  /**
   * Handle file complete
   * @param {string} name - File name
   * @param {string} path - File path
   */
  onFileComplete (name: string, path: string | null) {
    if (this.currentTransfer) {
      this.currentTransfer.transferred = this.currentTransfer.size
      this.currentTransfer.path = path
      // Call directly to ensure 100% is displayed immediately
      this._doWriteProgress(true)
      // Add newline after completion and reset row tracker for next file
      this.writeToTerminal('\r\n')
      this._prevProgressRows = 0
    }
    this.currentTransfer = null
  }

  /**
   * Handle file skipped (already exists on remote side)
   * @param {string} name - File name
   * @param {string} message - Skip message
   */
  onFileSkipped (name: string, message: string) {
    this.writeToTerminal(`\r\n\x1b[33m\x1b[1mSKIPPED: ${name} - ${message}\x1b[0m\r\n`)
    this.currentTransfer = null
  }

  /**
   * Write progress to terminal (throttled for updates, immediate for completion)
   * @param {boolean} isComplete - Whether this is the final completion display
   */
  writeProgress = throttle((isComplete = false) => {
    this._doWriteProgress(isComplete)
  }, 500)

  /**
   * Internal function to actually write progress
   * @param {boolean} isComplete - Whether this is the final completion display
   */
  _doWriteProgress (isComplete = false) {
    if (!this.currentTransfer || !this.terminal?.term) return

    const { name, size, transferred, path, serverSpeed } = this.currentTransfer
    const speed = serverSpeed || 0
    const displayName = path || name
    const formatSize = (bytes: number) => filesize(bytes)

    this.writeProgressBar({
      name: displayName,
      size,
      transferred,
      speed,
      isComplete,
      formatSize
    })
  }
}

export default ZmodemClient
