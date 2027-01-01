import type { TerminalHost, TerminalState } from './index'
import { pick } from 'lodash-es'
import { notification } from '../../common/notification'
import ShowItem from '../../common/show-item.tsx'
import { getTerminalInfoRef } from '../../common/ref.ts'
import { saveDialog } from '../../../services/dialogs.ts'
import { startTerminalLogFile, toggleTerminalLog } from '../terminal-apis.ts'
import { getFolderFromFilePath } from '../../sftp/file-read.ts'

const e = window.translate
const infoFields = ['saveTerminalLogToFile', 'addTimeStampToTermLog', 'logPath', 'logFileName'] as const

/**
 * Session logging / recording: dumping the buffer to disk and keeping the
 * timestamped log file running.
 */
export const logMixin = {
  syncTermInfo<K extends typeof infoFields[number]> (stateUpdate: Pick<TerminalState, K>) {
    this.setState(stateUpdate)
    const infoUpdate = pick(stateUpdate, infoFields) as typeof stateUpdate
    if (Object.keys(infoUpdate).length) {
      getTerminalInfoRef(this.props.tab.id)?.setState(infoUpdate)
    }
  },

  async openLogSaveDialog (titleKey: string) {
    const { logName } = this.props
    const result = await saveDialog({
      title: e(titleKey),
      defaultPath: logName + '.log',
      filters: [
        { name: 'Log files', extensions: ['log'] }
      ],
      properties: ['createDirectory', 'showOverwriteConfirmation']
    })
    if (result.canceled || !result.filePath) {
      return null
    }
    return result.filePath
  },

  async onSaveTerminalLog () {
    const filePath = await this.openLogSaveDialog('saveTerminalLogToFile')
    // The session may have ended during the native dialog. A missing buffer
    // must never truncate the target, but a live empty buffer is a valid log.
    if (!filePath || this.onClose || !window.fs.writeFile) return
    const content = this.getTerminalBufferText()
    if (content === undefined) return
    try {
      const written = await window.fs.writeFile(filePath, content)
      if (!written) throw new Error('Failed to write terminal log')
    } catch (error) {
      window.store.onError(error)
      return
    }
    if (this.onClose) return
    // Restored scrollback is available even if reconnecting never succeeded.
    if (this.pid && !this.state.sessionStopped) {
      const { addTimeStampToTermLog } = this.state
      startTerminalLogFile(this.pid, filePath, addTimeStampToTermLog).catch(window.store.onError)
      const { path: logPath, name: logFileName } = getFolderFromFilePath(filePath, false)
      this.syncTermInfo({ saveTerminalLogToFile: true, logPath, logFileName })
    }
    notification.success({
      message: e('saveTerminalLogToFile'),
      description: <ShowItem to={filePath}>{filePath}</ShowItem>,
      duration: 5
    })
  },

  async onRecord () {
    const filePath = await this.openLogSaveDialog('record')
    if (!filePath || this.onClose || this.state.sessionStopped || !this.pid || !this.term) {
      return
    }
    const { addTimeStampToTermLog } = this.state
    startTerminalLogFile(this.pid, filePath, addTimeStampToTermLog).catch(window.store.onError)
    const { path: logPath, name: logFileName } = getFolderFromFilePath(filePath, false)
    this.syncTermInfo({ saveTerminalLogToFile: true, logPath, logFileName })
    this.setState({ recording: true, recordingFilePath: filePath })
    notification.success({
      message: e('record'),
      description: <ShowItem to={filePath}>{filePath}</ShowItem>,
      duration: 5
    })
  },

  onStopRecord () {
    if (!this.pid || this.onClose) return
    const { recordingFilePath } = this.state
    toggleTerminalLog(this.pid).catch(window.store.onError)
    this.syncTermInfo({ saveTerminalLogToFile: false })
    this.setState({ recording: false, recordingFilePath: '' })
    notification.success({
      message: e('stopRecord'),
      description: <ShowItem to={recordingFilePath}>{recordingFilePath}</ShowItem>
    })
  },

  handleShowInfo () {
    const { logName, tab } = this.props
    const infoProps = {
      logName,
      id: tab.id,
      pid: tab.id,
      isRemote: this.isRemote(),
      isActive: this.isActiveTerminal()
    }
    Object.assign(window.store.terminalInfoProps, infoProps)
  }
} satisfies ThisType<TerminalHost>
