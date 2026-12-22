import { terminalDropUploads, terminalDropFiles } from '../../../common/terminal-drop-uploads.js'
import message from '../../common/message'
import { getFilePath, isUnsafeFilename } from '../../../common/file-drop-utils.js'
import { quotePosixShellArg, sanitizeTerminalCwd, shellName } from '../ssh-reload-state.js'
import { isWin } from '../../../common/constants.js'

/**
 * Files dropped onto the terminal: either quoted paths typed into the shell,
 * or an upload through trzsz / zmodem / xmodem for ssh and serial sessions.
 */
export const fileDropMixin = {
  onDrop (e) {
    const dt = e.dataTransfer
    const fromFile = dt.getData('fromFile')
    const droppedFiles = fromFile
      ? terminalDropFiles(fromFile)
      : Array.from(dt.files || [], file => ({ path: getFilePath(file), isRemote: false }))
    if (!droppedFiles.length) return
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
      this.setState({ dropFileModalVisible: true, droppedFiles })
    } else {
      this.handleDropFileAction(ssh ? behavior : 'inputOnly', droppedFiles)
    }
  },

  handleDropFileModalCancel () {
    this.setState({
      dropFileModalVisible: false,
      droppedFiles: []
    })
  },

  handleDropFileAction (action, filesOverride) {
    const droppedFiles = filesOverride || this.state.droppedFiles
    if (!droppedFiles || !droppedFiles.length) {
      this.handleDropFileModalCancel()
      return
    }

    const paths = droppedFiles.map(f => f.path)
    const upload = terminalDropUploads.find(option => option.command === action)
    const xmodem = action === 'xmodem'
    this.handleDropFileModalCancel()
    if (upload || xmodem) {
      if (droppedFiles.some(file => file.isRemote)) return
      const { xmodemClient, trzszClient, zmodemClient } = this
      const client = xmodem ? xmodemClient : upload.protocol === 'trz' ? trzszClient : zmodemClient
      if (!client) return message.warning('File transfer is unavailable')
      if ([xmodemClient, trzszClient, zmodemClient].some(c => c?.isActive || c?.pendingMcpSelection)) {
        return message.warning('A transfer is already in progress')
      }
      // Only the chosen protocol in this terminal may consume the files.
      // Its pending selection expires if no handshake arrives.
      client.setMcpSelection({ files: paths })
      try {
        if (xmodem) return client.initiateSend()
        this.attachAddon._sendData(`${upload.command}\r`)
      } catch (err) {
        client.clearMcpSelection()
        throw err
      }
      return
    }

    // Quote for the receiving shell regardless of which pane supplied the path.
    const shell = this.isLocal() && shellName(this.localShell || (isWin
      ? this.props.tab.execWindows || this.props.config.execWindows || 'cmd'
      : ''))
    if (shell === 'cmd' && paths.some(p => /[%!]/.test(p))) {
      return message.error('File name contains unsafe characters')
    }
    if (paths.some(p => /[\u2018-\u201b]/.test(p)) && (!shell || shell === 'pwsh' || shell === 'powershell')) {
      return message.error('File name contains unsafe characters')
    }
    const input = paths.map(path => {
      if (shell === 'cmd') return `"${path}"`
      if (shell === 'fish') return quotePosixShellArg(path.replaceAll('\\', '\\\\'))
      return quotePosixShellArg(path)
    }).join(' ')
    this.attachAddon._sendData(input)
  }
}
