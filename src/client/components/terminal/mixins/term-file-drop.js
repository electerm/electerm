import { terminalDropUploads, terminalDropFiles } from '../../../common/terminal-drop-uploads.js'
import message from '../../common/message'
import { getFilePath, isUnsafeFilename } from '../../../common/file-drop-utils.js'
import { quotePosixShellArg, sanitizeTerminalCwd } from '../ssh-reload-state.js'
import { connectionMap } from '../../../common/constants.js'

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

    const { type } = this.props.tab
    const behavior = this.props.config.dragDropBehavior || 'ask'
    // Keep confirmation for remote paths. They can be inserted as text,
    // but can never be used as local upload sources.
    const remote = droppedFiles.some(file => file.isRemote)
    if (type === connectionMap.serial ||
      (type === connectionMap.ssh && (behavior === 'ask' || (remote && behavior !== 'inputOnly')))) {
      this.setState({ dropFileModalVisible: true, droppedFiles })
    } else {
      this.handleDropFileAction(type === connectionMap.ssh ? behavior : 'inputOnly', droppedFiles)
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

    const filePaths = droppedFiles.map(f => f.path)

    const upload = terminalDropUploads.find(option => option.command === action)
    if (upload) {
      const client = upload.protocol === 'trz' ? this.trzszClient : this.zmodemClient
      if (client?.isActive) {
        message.warning('A transfer is already in progress')
      } else {
        window._apiControlSelectFile = filePaths
        this.attachAddon._sendData(`${upload.command}\r`)
      }
      this.handleDropFileModalCancel()
      return
    }

    switch (action) {
      case 'xmodem': {
        if (this.xmodemClient && this.xmodemClient.isActive) {
          message.warning('A transfer is already in progress')
          this.handleDropFileModalCancel()
          return
        }
        // Use XMODEM send with the dropped files
        window._apiControlSelectFile = filePaths
        if (this.xmodemClient) {
          this.xmodemClient.initiateSend()
        }
        break
      }
      case 'inputOnly':
      default: {
        const filesAll = droppedFiles.map(file => file.isRemote
          ? quotePosixShellArg(file.path)
          : `"${file.path}"`).join(' ')
        this.attachAddon._sendData(filesAll)
        break
      }
    }

    this.handleDropFileModalCancel()
  }
}
