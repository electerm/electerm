import uid from '../../common/uid.ts'
import resolve, { fileEntryPath } from '../../common/resolve.ts'
import type { DataId } from '../../common/bookmark-types'
import type { PaneFile } from '../../types/sftp-view'

interface Props {
  fromFile: PaneFile
  toPath: string
  sourceRoute?: string
  targetRoute?: string
  sourceTabId: DataId
  sourceHost?: string
  title?: string
  tabType?: string
  targetTabId: DataId
  targetHost?: string
  targetTitle?: string
  targetTabType?: string
  onDone(id: string): void
}

// Keep the transfer queue serializable. The queue reports each stage by
// ID, independently of whether the user records or clears transfer history.
export default class Remote2RemoteHandler {
  declare props: Props
  declare id: string
  declare tempPath: string
  declare downloadId?: string
  declare uploadId?: string
  declare finished?: boolean

  constructor (props: Props) {
    this.props = props
    this.id = uid()
    this.tempPath = resolve(window.pre.tempDir, 'electerm-' + this.id)
  }

  start () {
    const { fromFile, sourceTabId, targetTabId, sourceHost, title, tabType } = this.props
    this.downloadId = uid()
    const added = window.store.addTransferList([{
      id: this.downloadId,
      typeFrom: 'remote',
      typeTo: 'local',
      fromPath: fileEntryPath(fromFile),
      toPath: this.tempPath,
      tabId: sourceTabId,
      fileRoute: this.props.sourceRoute,
      // The second stage still needs this tab in the current window.
      targetTabId,
      host: sourceHost,
      title,
      tabType,
      operation: '',
      remote2remoteStep: 1,
      remote2remoteId: this.id
    }])
    return added === false ? this.stop() : undefined
  }

  onStepEnd (id: DataId, success: boolean) {
    if (this.finished || id !== (this.uploadId || this.downloadId)) return
    if (!success || this.uploadId) return this.stop()
    // The regular upload queue stats the downloaded file before sending it.
    const { targetTabId, targetHost, targetTitle, targetTabType, toPath } = this.props
    this.uploadId = uid()
    const added = window.store.addTransferList([{
      id: this.uploadId,
      typeFrom: 'local',
      typeTo: 'remote',
      fromPath: this.tempPath,
      toPath,
      tabId: targetTabId,
      fileRoute: this.props.targetRoute,
      host: targetHost,
      title: targetTitle,
      tabType: targetTabType,
      operation: '',
      remote2remoteStep: 2,
      remote2remoteId: this.id,
      originalId: this.downloadId
    }])
    return added === false ? this.stop() : undefined
  }

  async stop () {
    if (this.finished) return
    this.finished = true
    this.props.onDone(this.id)
    await window.fs.rmrf?.(this.tempPath).catch(() => {})
  }
}
