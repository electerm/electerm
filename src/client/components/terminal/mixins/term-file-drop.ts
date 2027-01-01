import type { DragEvent } from 'react'
import type { TerminalHost, TerminalState } from './index'
import type AttachAddonCustom from '../attach-addon-custom'
import { terminalDropUploads, terminalDropFiles } from '../../../common/terminal-drop-uploads.ts'
import message from '../../common/message'
import { getFilePath, isUnsafeFilename } from '../../../common/file-drop-utils.ts'
import { quoteCmdPath, quotePosixShellArg, sanitizeTerminalCwd, shellName } from '../ssh-reload-state.ts'
import { isWin } from '../../../common/platform.ts'

function ready (term: TerminalHost, socket = term.socket): term is TerminalHost & { attachAddon: AttachAddonCustom } {
  const { attachAddon, state } = term
  if (!term.onClose && !state.sessionStopped && !state.reattaching &&
    socket?.readyState === 1 && socket === term.socket && attachAddon?.socket === socket &&
    !attachAddon.disposed && typeof attachAddon._sendData === 'function') return true
  message.warning('The terminal is not connected')
  return false
}

/**
 * Files dropped onto the terminal: either quoted paths typed into the shell,
 * or an upload through trzsz / zmodem / xmodem for ssh and serial sessions.
 */
export const fileDropMixin = {
  onDrop (e: DragEvent) {
    const dt = e.dataTransfer
    const fromFile = dt.getData('fromFile')
    const droppedFiles = fromFile
      ? terminalDropFiles(fromFile)
      : Array.from(dt.files || [], file => ({ path: getFilePath(file) ?? '', isRemote: false }))
    if (!droppedFiles.length || !ready(this)) return
    if (droppedFiles.some(file => !sanitizeTerminalCwd(file.path) || isUnsafeFilename(file.path))) {
      message.error('File name contains unsafe characters')
      return
    }

    const ssh = this.isSsh()
    const behavior = this.props.config.dragDropBehavior || 'ask'
    // Keep confirmation for remote paths. They can be inserted as text,
    // but can never be used as local upload sources.
    const remote = droppedFiles.some(file => file.isRemote)
    if (this.isSerial() ||
      (ssh && (behavior === 'ask' || (remote && behavior !== 'inputOnly')))) {
      this.dropFileSocket = this.socket
      this.setState({ dropFileModalVisible: true, droppedFiles })
    } else {
      this.handleDropFileAction(ssh ? behavior : 'inputOnly', droppedFiles)
    }
  },

  handleDropFileModalCancel () {
    this.dropFileSocket = null
    this.setState({
      dropFileModalVisible: false,
      droppedFiles: []
    })
  },

  async handleDropFileAction (action: string, filesOverride?: TerminalState['droppedFiles']) {
    const droppedFiles = filesOverride || this.state.droppedFiles
    // A confirmation dialog may outlive the connection it was opened for.
    const socket = filesOverride ? this.socket : this.dropFileSocket
    this.handleDropFileModalCancel()
    if (!droppedFiles?.length || !ready(this, socket)) return

    const paths = droppedFiles.map(f => f.path)
    const upload = terminalDropUploads.find(option => option.command === action)
    if (upload || action === 'xmodem') {
      if (droppedFiles.some(file => file.isRemote)) return
      const { xmodemClient, trzszClient, zmodemClient } = this
      const client = upload ? (upload.protocol === 'trz' ? trzszClient : zmodemClient) : xmodemClient
      if (!client || client.socket !== socket) return message.warning('File transfer is unavailable')
      if ([xmodemClient, trzszClient, zmodemClient].some(c => c?.isActive || c?.pendingMcpSelection)) {
        return message.warning('A transfer is already in progress')
      }
      // Only the chosen protocol in this terminal may consume the files.
      // Its pending selection expires if no handshake arrives.
      client.setMcpSelection({ files: paths })
      try {
        if (upload) {
          this.attachAddon._sendData(`${upload.command}\r`)
        } else if (xmodemClient) {
          await xmodemClient.initiateSend()
          if (!ready(this, socket)) client.onSessionEnd()
        }
      } catch (err) {
        if (upload) client.clearMcpSelection()
        else client.onSessionEnd()
        message.error(err instanceof Error ? err.message : String(err))
      }
      return
    }

    // Quote for the receiving shell regardless of which pane supplied the path.
    const shell = this.isLocal() && shellName(this.localShell || (isWin
      ? this.props.tab.execWindows || this.props.config.execWindows || 'cmd'
      : ''))
    const input = paths.map(path => {
      if (shell === 'cmd') return quoteCmdPath(path)
      if (!shell && /^(?:[a-z]:[\\/]|\\\\)/i.test(path)) return quoteCmdPath(path, true)
      if ((!shell || shell === 'pwsh' || shell === 'powershell') && /[\u2018-\u201b]/.test(path)) return ''
      if (shell === 'fish') return quotePosixShellArg(path.replaceAll('\\', '\\\\'))
      return quotePosixShellArg(path)
    })
    if (input.includes('')) return message.error('File name contains unsafe characters')
    try {
      this.attachAddon._sendData(input.join(' '))
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    }
    return undefined
  }
} satisfies ThisType<TerminalHost>
