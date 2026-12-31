import uid from '../../common/uid.js'
import resolve, { fileEntryPath } from '../../common/resolve.js'

// Keep the transfer queue serializable. The queue reports each stage by
// ID, independently of whether the user records or clears transfer history.
export default class Remote2RemoteHandler {
  constructor (props) {
    this.props = props
    this.id = uid()
    this.tempPath = resolve(window.pre.tempDir, 'electerm-' + this.id)
  }

  start () {
    const { fromFile, sourceTabId, targetTabId, sourceHost, title, tabType } = this.props
    this.downloadId = uid()
    window.store.addTransferList([{
      id: this.downloadId,
      typeFrom: 'remote',
      typeTo: 'local',
      fromPath: fileEntryPath(fromFile),
      toPath: this.tempPath,
      tabId: sourceTabId,
      // The second stage still needs this tab in the current window.
      targetTabId,
      host: sourceHost,
      title,
      tabType,
      operation: '',
      remote2remoteStep: 1,
      remote2remoteId: this.id
    }])
  }

  onStepEnd (id, success) {
    if (this.finished || id !== (this.uploadId || this.downloadId)) return
    if (!success || this.uploadId) return this.stop()
    // The regular upload queue stats the downloaded file before sending it.
    const { targetTabId, targetHost, targetTitle, targetTabType, toPath } = this.props
    this.uploadId = uid()
    window.store.addTransferList([{
      id: this.uploadId,
      typeFrom: 'local',
      typeTo: 'remote',
      fromPath: this.tempPath,
      toPath,
      tabId: targetTabId,
      host: targetHost,
      title: targetTitle,
      tabType: targetTabType,
      operation: '',
      remote2remoteStep: 2,
      remote2remoteId: this.id,
      originalId: this.downloadId
    }])
  }

  async stop () {
    if (this.finished) return
    this.finished = true
    this.props.onDone(this.id)
    await window.fs.rmrf(this.tempPath).catch(() => {})
  }
}
