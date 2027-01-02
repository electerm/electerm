import { Component } from 'react'
import copy from 'json-deep-copy'
import { isFunction } from 'lodash-es'
import { transferHistoryEntry, transferRefId } from '../../models/transfer.ts'
import type { FileTransfer, Side, TransferDecision, TransferFile } from '../../models/transfer'
import type { DataId } from '../../common/bookmark-types'
import type { TransferHandle, TransferOptions } from '../../types/sftp'
import type { StoreConfig } from '../../types/platform'
import { errorText } from '../../common/error-text.ts'
import { typeMap, fileOperationsMap, fileActions } from '../../common/constants'
import format, { transferProgress } from './transfer-speed-format'
import { transferChannel, renameTarget } from './transfer-actions.ts'
import { transferFtpFile, transferFtpFiles, transferFtpFolders, transferFtpFolder } from './ftp-folder.ts'
import type { FtpChild, FtpFolder } from './ftp-folder'
import type { PlannedEntry } from './plan-ftp-folder'
import {
  getLocalFileInfo,
  getRemoteFileInfo,
  getFolderFromFilePath
} from '../sftp/file-read'
import { fileRoute } from '../sftp/file-route.ts'
import { refsTransfers, refsStatic, getSftpRef } from '../common/ref'
import { notification } from '../common/notification'
import './transfer.styl'

interface Props extends Pick<FileTransfer, 'inited' | 'pausing'> {
  transfer: FileTransfer
  config: Pick<StoreConfig, 'disableTransferHistory'>
  index?: number
}

type Update = Parameters<TransferOptions['onEnd']>[0] & Pick<FileTransfer, 'status' | 'error'> & { skipped?: boolean }

export default class TransportAction extends Component<Props> {
  declare id: string
  declare tabId: DataId
  declare terminalId?: string
  declare isFtp: boolean
  declare transferred: number
  declare started?: boolean
  declare startTime: number
  declare paused?: boolean
  declare onCancel?: boolean
  declare transport?: TransferHandle | null
  declare fromFile?: TransferFile | null
  declare resolvePolicy?: TransferDecision
  declare oldPath?: string
  declare newPath?: string

  constructor (props: Props) {
    super(props)
    const { tabId } = props.transfer
    const sftp = getSftpRef(tabId)
    this.id = transferRefId(props.transfer)
    this.tabId = tabId
    refsTransfers.add(this.id, this)
    this.transferred = 0
    this.isFtp = sftp?.type === 'ftp'
    this.terminalId = sftp?.terminalId
  }

  componentDidMount () {
    if (this.props.inited) {
      this.initTransfer()
    }
  }

  componentDidUpdate (prevProps: Props) {
    if (
      prevProps.inited !== this.props.inited &&
      this.props.inited === true
    ) {
      this.initTransfer()
    }
    if (
      this.props.pausing !== prevProps.pausing
    ) {
      if (this.props.pausing) {
        this.pause()
      } else {
        this.resume()
      }
    }
  }

  componentWillUnmount () {
    this.onCancel = true
    this.transport && this.transport.destroy()
    this.transport = null
    this.fromFile = null
    // Removing a queued or active job also cancels a staged copy. A
    // completed download may already have advanced to a different job ID.
    this.endRemoteStep(false)
    refsTransfers.remove(this.id)
  }

  // A tab can reconnect while waiting for a queue slot, a conflict
  // decision or the next batch of a recursive FTP transfer.
  getPanel (tabId: DataId) {
    const panel = getSftpRef(tabId)
    const expected = this.props.transfer.fileRoute
    return !expected || fileRoute(panel?.sftp) === expected ? panel : undefined
  }

  requireSftp (tabId: DataId) {
    const sftp = this.getPanel(tabId)?.sftp
    if (!sftp) throw new Error('File transfer connection unavailable')
    return sftp
  }

  localCheckExist = (path: string) => {
    return getLocalFileInfo(path)
      .catch(() => null)
  }

  remoteCheckExist = (path: string, tabId: DataId) => {
    const sftp = this.getPanel(tabId)?.sftp
    if (!sftp) {
      console.log('remoteCheckExist error', 'sftp not exist')
      return false
    }
    return getRemoteFileInfo(sftp, path)
      .catch((e) => {
        console.log('remoteCheckExist error', e)
        return false as const
      })
  }

  checkExist = (type: Side, path: string, tabId: DataId) => {
    return type === typeMap.local ? this.localCheckExist(path) : this.remoteCheckExist(path, tabId)
  }

  update = (up: Partial<FileTransfer>) => {
    const { id } = this.props.transfer
    refsStatic.get('transfer-queue')?.addToQueue(
      'update',
      id,
      up
    )
  }

  tagTransferError = (id: DataId, errorMsg: string) => {
    const { store } = window
    const { fileTransfers } = store
    const index = fileTransfers.findIndex(d => d.id === id)
    if (index < 0) {
      return
    }

    const tr = transferHistoryEntry(fileTransfers[index], Date.now(), { error: errorMsg })
    if (!this.props.config.disableTransferHistory) store.addTransferHistory(tr)
    if (this.props.transfer.fileRoute || tr.remote2remoteId || this.props.config.disableTransferHistory) {
      store.onError(new Error(errorMsg + ': ' + tr.fromPath))
    }
    refsStatic.get('transfer-queue')?.addToQueue(
      'delete',
      id
    )
  }

  remoteList = () => {
    window.store.remoteList(this.tabId)
  }

  localList = () => {
    window.store.localList(this.props.transfer.localTabId ?? this.tabId)
  }

  endRemoteStep = (success: boolean) => {
    const { transfer } = this.props
    if (transfer.remote2remoteId) {
      refsStatic.get('remote2remote-handlers')?.onStepEnd(transfer, success)
    }
  }

  onEnd = (update: Update = {}) => {
    if (this.onCancel) {
      return
    }
    const { warnings } = update
    if (warnings?.length) {
      notification.warning({
        message: warnings.length === 1 ? '1 entry skipped' : `${warnings.length} entries skipped`,
        description: (
          <details>
            <summary>Show details</summary>
            <ul>
              {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
            </ul>
          </details>
        )
      })
    }
    const {
      transfer,
      config
    } = this.props
    const {
      typeTo
    } = transfer
    const finishTime = Date.now()
    if (!config.disableTransferHistory) {
      const fromFile = transfer.fromFile || this.fromFile
      const size = update.size ?? update.transferred ?? fromFile?.size ?? 0
      const result = update.status === 'exception'
        ? { error: update.error || 'File transfer failed' }
        : { startTime: this.startTime, size, speed: format(size, this.startTime) }
      window.store.addTransferHistory(transferHistoryEntry(transfer, finishTime, result))
    }
    this.endRemoteStep(!update.skipped && update.status !== 'exception')
    if (transfer.fileRoute && !this.getPanel(this.tabId)) return this.cancel()
    this.cancel(typeTo === typeMap.local ? this.localList : this.remoteList)
  }

  onData: TransferOptions['onData'] = transferred => {
    if (this.onCancel) {
      return
    }
    const { transfer } = this.props
    const fromFile = transfer.fromFile || this.fromFile || {}
    this.update(transferProgress(transferred, fromFile.size, this.startTime))
  }

  cancel = (callback?: () => void) => {
    if (this.onCancel) {
      return
    }
    this.onCancel = true
    this.transport && this.transport.destroy()
    this.transport = null
    refsStatic.get('transfer-queue')?.addToQueue(
      'delete',
      this.props.transfer.id
    )
    if (isFunction(callback)) {
      callback()
    }
  }

  pause = () => {
    this.paused = true
    this.transport?.pause()
  }

  resume = () => {
    this.paused = false
    this.transport?.resume()
  }

  mvOrCp = () => {
    const {
      transfer
    } = this.props
    const {
      fromPath,
      toPath,
      typeFrom,
      tabId,
      operation // 'mv' or 'cp'
    } = transfer

    if (!operation) return this.onError(new Error('Missing file operation'))

    // Use this.newPath when set (e.g. user chose rename from conflict modal)
    let finalToPath = this.newPath || toPath

    // Check if it's a copy operation to the same path (no rename decision pending)
    if (!this.newPath && fromPath === toPath && operation === fileOperationsMap.cp) {
      finalToPath = this.handleRename(toPath, typeFrom === typeMap.remote).newPath
      transfer.toPath = finalToPath
      this.update({
        toPath: finalToPath
      })
    }
    if (typeFrom === typeMap.local) {
      if (!window.fs[operation]) return this.onError(new Error('Local file operation unavailable'))
      return window.fs[operation](fromPath, finalToPath)
        .then(() => this.onEnd())
        .catch(this.onError)
    }
    const panel = this.getPanel(tabId)
    if (!panel?.sftp) return this.onError(new Error('File transfer connection unavailable'))
    const sftp = panel.sftp
    return sftp[operation](fromPath, finalToPath)
      .then(() => {
        // Keep the batched refresh, but drop moved names before it
        // tries to restore the source selection across remote pages.
        if (operation === fileOperationsMap.mv && panel.sftp === sftp && fromPath !== finalToPath) {
          const { path, name } = getFolderFromFilePath(fromPath, true)
          panel.forgetRemovedFiles([{ path: path || '/', name }])
        }
        this.onEnd()
      })
      .catch(this.onError)
  }

  transferFile = async (transfer = this.props.transfer, onEnd = this.onEnd) => {
    const fromFile = transfer.fromFile || this.fromFile
    if (!fromFile) throw new Error('Missing transfer source')
    const { action, ...channel } = transferChannel(transfer, fromFile, this.newPath || transfer.toPath)
    const sftp = this.requireSftp(this.tabId)
    const transport = await sftp[action]({
      ...channel,
      isDirectory: !!fromFile.isDirectory,
      onData: this.onData,
      onError: this.onError,
      onEnd
    })
    if (this.onCancel) transport.destroy()
    else {
      this.transport = transport
      if (this.paused ?? this.props.pausing) transport.pause()
    }
  }

  isTransferAction = (action: string) => {
    return action.includes('rename') || action === 'transfer'
  }

  initTransfer = async () => {
    if (this.started) {
      return
    }
    this.started = true
    const { transfer } = this.props
    const {
      id,
      typeFrom,
      typeTo,
      fromPath,
      toPath,
      operation
    } = transfer

    if (
      typeFrom === typeTo &&
      fromPath === toPath &&
      operation === fileOperationsMap.mv
    ) {
      return this.cancel()
    }

    if (transfer.fileRoute && !this.getPanel(this.tabId)) {
      return this.onError(new Error('File transfer connection unavailable or changed'))
    }

    const t = Date.now()
    this.update({
      startTime: t
    })
    this.startTime = t

    // The worker may still be connected after the server goes offline.
    // Preserve the source error instead of treating it as a missing path.
    const remotePaste = transfer.fileRoute && typeFrom === typeMap.remote
    let fromFile
    try {
      fromFile = transfer.fromFile || (remotePaste
        ? await getRemoteFileInfo(this.requireSftp(this.tabId), fromPath)
        : await this.checkExist(typeFrom, fromPath, this.tabId))
    } catch (error) {
      return this.tagTransferError(id, errorText(error))
    }
    if (this.onCancel) return
    if (!fromFile) {
      return this.tagTransferError(id, 'file not exist')
    }
    this.fromFile = fromFile
    this.update({
      fromFile
    })
    if (fromPath === toPath && typeFrom === typeTo) {
      return this.mvOrCp()
    }
    const hasConflict = await this.checkConflict()
    if (hasConflict) {
      return
    }

    if (typeFrom === typeTo) {
      return this.mvOrCp()
    }
    this.startTransfer()
  }

  checkConflict = async (transfer = this.props.transfer) => {
    const {
      typeTo,
      toPath,
      tabId
    } = transfer
    const transferStillExists = window.store.fileTransfers.some(t => t.id === transfer.id)
    if (!transferStillExists) {
      return false
    }
    const toFile = await this.checkExist(typeTo, toPath, tabId)

    if (toFile) {
      this.update({
        toFile
      })
      const policy = transfer.resolvePolicy || this.resolvePolicy
      if (policy) {
        this.onDecision(policy)
        return true
      }
      const fromFile = transfer.fromFile || this.fromFile
      if (!fromFile) return true
      const transferWithToFile = {
        ...copy(transfer),
        toFile,
        fromFile: copy(fromFile)
      }
      refsStatic.get('transfer-conflict')?.addConflict(transferWithToFile)
      return true
    }
    return false
  }

  onDecision = (policy: TransferDecision) => {
    if (policy === fileActions.skip || policy === fileActions.cancel) {
      return this.onEnd({ skipped: true })
    }

    if (policy === fileActions.rename || policy === fileActions.renameAll) {
      const {
        typeTo,
        toPath
      } = this.props.transfer
      this.oldPath = toPath
      const { newPath } = this.handleRename(toPath, typeTo === typeMap.remote)
      this.update({
        toPath: newPath
      })
      this.newPath = newPath
    }

    const { typeFrom, typeTo } = this.props.transfer
    if (typeFrom === typeTo) {
      return this.mvOrCp()
    }
    this.startTransfer()
  }

  startTransfer = async () => {
    const { fromFile = this.fromFile } = this.props.transfer
    if (!fromFile || this.onCancel) {
      return
    }
    try {
      if (this.isFtp && fromFile.isDirectory) {
        await this.transferFolderRecursive()
        this.onEnd({ transferred: this.transferred, size: this.transferred })
      } else {
        await this.transferFile()
      }
    } catch (error) {
      // Opening the channel can fail before a transfer has callbacks.
      if (!this.onCancel) this.onError(error)
    }
  }

  list = async (type: Side, path: string, tabId: DataId) => {
    const sftp = this.getPanel(tabId)
    return sftp?.[`${type}List` as const](true, path)
  }

  handleRename = renameTarget

  transferFileAsSubTransfer = async (transfer: FtpChild) => {
    const sftp = this.requireSftp(this.tabId)
    return transferFtpFile(sftp, transfer, size => {
      // FTP discovers nested folders as it goes. Report bytes without guessing a total.
      this.transferred += size
      this.onData({ transferred: this.transferred, total: null })
    })
  }

  getDefaultTransfer = (): FtpFolder => {
    const { transfer } = this.props
    return this.newPath ? { ...transfer, toPath: this.newPath, isRenamed: true } : transfer
  }

  transferFiles = (files: readonly PlannedEntry[], batch: number, transfer: FtpFolder) => {
    return transferFtpFiles(this, files, batch, transfer)
  }

  transferFolders = (folders: readonly PlannedEntry[], batch: number, transfer: FtpFolder) => {
    return transferFtpFolders(this, folders, batch, transfer)
  }

  transferFolderRecursive = (transfer = this.getDefaultTransfer(), createFolder = true) => {
    return transferFtpFolder(this, transfer, createFolder)
  }

  onError = (e: unknown) => {
    this.onEnd({
      status: 'exception',
      error: e instanceof Error ? e.message : String(e)
    })
    window.store.onError(e)
  }

  mkdir = async (transfer = this.props.transfer) => {
    const {
      typeTo,
      toPath,
      tabId
    } = transfer
    if (typeTo === typeMap.local) {
      if (transfer.fileRoute) this.requireSftp(tabId)
      if (!window.fs.mkdir) throw new Error('Local directory creation unavailable')
      return window.fs.mkdir(toPath)
        .then(() => true)
        .catch(() => false)
    }
    const sftp = this.requireSftp(tabId)
    // FTP ensureDir accepts existing directories. Surface a rejected
    // destination instead of treating it as a successful empty upload.
    await sftp.mkdir(toPath)
    return true
  }

  render () {
    return null
  }
}
