import { Component } from 'react'
import copy from 'json-deep-copy'
import { isFunction } from 'lodash-es'
import generate from '../../common/uid'
import { typeMap, transferTypeMap, fileOperationsMap, fileActions } from '../../common/constants'
import format, { computeLeftTime, computePassedTime } from './transfer-speed-format'
import {
  getLocalFileInfo,
  getRemoteFileInfo,
  getFolderFromFilePath
} from '../sftp/file-read'
import { fileEntryPath } from '../../common/resolve'
import { tagFilename } from '../../common/sanitize-filename'
import { isMac, isWin } from '../../common/platform'
import planFtpFolder from './plan-ftp-folder'
import { refsTransfers, refsStatic, refs } from '../common/ref'
import { notification } from '../common/notification'
import './transfer.styl'

const { assign } = Object

// The folder is the only queue entry that prevents a tab move. Keep it
// there until every operation already started in this batch has settled.
async function finishFolderBatch (tasks) {
  const results = await Promise.allSettled(tasks)
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

export default class TransportAction extends Component {
  constructor (props) {
    super(props)
    const {
      id,
      transferBatch = '',
      tabId
    } = props.transfer
    const sftp = refs.get('sftp-' + tabId)
    this.id = `tr-${transferBatch}-${id}`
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

  componentDidUpdate (prevProps) {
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

  localCheckExist = (path) => {
    return getLocalFileInfo(path)
      .catch(() => null)
  }

  remoteCheckExist = (path, tabId) => {
    const sftp = refs.get('sftp-' + tabId)?.sftp
    if (!sftp) {
      console.log('remoteCheckExist error', 'sftp not exist')
      return false
    }
    return getRemoteFileInfo(sftp, path)
      .then(r => r)
      .catch((e) => {
        console.log('remoteCheckExist error', e)
        return false
      })
  }

  checkExist = (type, path, tabId) => {
    return this[type + 'CheckExist'](path, tabId)
  }

  update = (up) => {
    const { id } = this.props.transfer
    refsStatic.get('transfer-queue')?.addToQueue(
      'update',
      id,
      up
    )
  }

  tagTransferError = (id, errorMsg) => {
    const { store } = window
    const { fileTransfers } = store
    const index = fileTransfers.findIndex(d => d.id === id)
    if (index < 0) {
      return
    }

    const tr = copy(fileTransfers[index])
    assign(tr, {
      host: tr.host,
      error: errorMsg,
      finishTime: Date.now()
    })
    if (!this.props.config.disableTransferHistory) store.addTransferHistory(tr)
    if (tr.remote2remoteId || this.props.config.disableTransferHistory) {
      store.onError(new Error(errorMsg + ': ' + tr.fromPath))
    }
    refsStatic.get('transfer-queue')?.addToQueue(
      'delete',
      id
    )
  }

  // insert = (insts) => {
  //   const { fileTransfers } = window.store
  //   const { index } = this.props
  //   fileTransfers.splice(index, 1, ...insts)
  // }

  remoteList = () => {
    window.store.remoteList(this.tabId)
  }

  localList = () => {
    window.store.localList(this.props.transfer.localTabId ?? this.tabId)
  }

  endRemoteStep = success => {
    const { transfer } = this.props
    if (transfer.remote2remoteId) {
      refsStatic.get('remote2remote-handlers')?.onStepEnd(transfer, success)
    }
  }

  onEnd = (update = {}) => {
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
      const size = update.size ?? update.transferred ?? fromFile.size
      const r = copy(transfer)
      assign(r, {
        finishTime,
        startTime: this.startTime,
        size,
        next: null,
        speed: format(size, this?.startTime)
      })
      window.store.addTransferHistory(
        r
      )
    }
    this.endRemoteStep(!update.skipped && update.status !== 'exception')
    this.cancel(this[typeTo + 'List'])
  }

  onData = (transferred) => {
    if (this.onCancel) {
      return
    }
    const { transfer } = this.props
    const fromFile = transfer.fromFile || this.fromFile || {}
    const folderProgress = typeof transferred === 'object' && transferred !== null
    const transferredValue = folderProgress ? transferred.transferred : transferred
    const total = folderProgress && transferred.total === null
      ? null
      : (folderProgress && transferred.total) || fromFile.size || 0
    const up = {
      status: 'active',
      transferred: transferredValue,
      totalBytes: total,
      startTime: this.startTime,
      speed: format(transferredValue, this.startTime)
    }
    if (total === null) {
      up.percent = null
      up.leftTime = null
      up.leftTimeInt = null
    } else {
      up.percent = total === 0 ? 100 : Math.min(100, Math.floor(100 * transferredValue / total))
      assign(up, computeLeftTime(transferredValue, total, this.startTime))
    }
    up.passedTime = computePassedTime(up.startTime)
    this.update(up)
  }

  cancel = (callback) => {
    if (this.onCancel) {
      return
    }
    this.onCancel = true
    this.transport && this.transport.destroy()
    this.transport = null
    // window.store.cancelTransfer(this.props.transfer.id)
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
      return window.fs[operation](fromPath, finalToPath)
        .then(this.onEnd)
        .catch(e => {
          this.onEnd()
          this.onError(e)
        })
    }
    const panel = refs.get('sftp-' + tabId)
    const sftp = panel.sftp
    return sftp[operation](fromPath, finalToPath)
      .then(result => {
        // Keep the batched refresh, but drop moved names before it
        // tries to restore the source selection across remote pages.
        if (operation === fileOperationsMap.mv && panel.sftp === sftp && fromPath !== finalToPath) {
          const { path, name } = getFolderFromFilePath(fromPath, true)
          panel.forgetRemovedFiles([{ path: path || '/', name }])
        }
        this.onEnd(result)
      })
      .catch(e => {
        this.onEnd()
        this.onError(e)
      })
  }

  transferFile = async (transfer = this.props.transfer, onEnd = this.onEnd) => {
    const {
      fromPath,
      typeFrom,
      toFile = {}
    } = transfer
    const toPath = this.newPath || transfer.toPath
    const fromFile = transfer.fromFile || this.fromFile
    const fromMode = fromFile.mode
    const transferType = typeFrom === typeMap.local ? transferTypeMap.upload : transferTypeMap.download
    const isDown = transferType === transferTypeMap.download
    const localPath = isDown
      ? toPath
      : fromPath
    const remotePath = isDown
      ? fromPath
      : toPath
    const mode = toFile.mode || fromMode
    const sftp = refs.get('sftp-' + this.tabId).sftp
    const transport = await sftp[transferType]({
      remotePath,
      localPath,
      isDirectory: !!fromFile.isDirectory,
      options: { mode },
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

  isTransferAction = (action) => {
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

    const t = Date.now()
    this.update({
      startTime: t
    })
    this.startTime = t

    const fromFile = transfer.fromFile
      ? transfer.fromFile
      : await this.checkExist(typeFrom, fromPath, this.tabId)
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
      if (transfer.resolvePolicy) {
        this.onDecision(transfer.resolvePolicy)
        return true
      }
      if (this.resolvePolicy) {
        this.onDecision(this.resolvePolicy)
        return true
      }
      const transferWithToFile = {
        ...copy(transfer),
        toFile,
        fromFile: copy(transfer.fromFile || this.fromFile)
      }
      refsStatic.get('transfer-conflict')?.addConflict(transferWithToFile)
      return true
    }
    return false
  }

  onDecision = (policy) => {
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

  list = async (type, path, tabId) => {
    const sftp = refs.get('sftp-' + tabId)
    return sftp[type + 'List'](true, path)
  }

  handleRename = (fromPath, isRemote) => {
    const parts = getFolderFromFilePath(fromPath, isRemote)
    const newName = tagFilename(parts, `(rename-${generate()})`)
    const newPath = isRemote
      ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) + newName
      : fileEntryPath({ type: typeMap.local, path: parts.path, name: newName })
    return {
      newPath,
      newName
    }
  }

  transferFileAsSubTransfer = async (transfer) => {
    const {
      fromPath,
      toPath,
      typeFrom,
      fromFile: {
        mode: fromMode,
        size: fileSize
      },
      toFile = {}
    } = transfer

    const transferType = typeFrom === typeMap.local ? transferTypeMap.upload : transferTypeMap.download
    const isDown = transferType === transferTypeMap.download
    const localPath = isDown ? toPath : fromPath
    const remotePath = isDown ? fromPath : toPath
    const mode = toFile.mode || fromMode
    const sftp = refs.get('sftp-' + this.tabId).sftp
    return new Promise((resolve, reject) => {
      let transport

      const onSubEnd = () => {
        // FTP discovers nested folders as it goes. Count each file once
        // and report bytes without guessing a percentage or ETA.
        if (fileSize) {
          this.transferred += fileSize
          this.onData({ transferred: this.transferred, total: null })
        }
        if (transport) {
          transport.destroy()
          transport = null
        }
        resolve()
      }

      const onSubError = (error) => {
        if (transport) {
          transport.destroy()
          transport = null
        }
        reject(error)
      }

      sftp[transferType]({
        remotePath,
        localPath,
        options: { mode },
        onData: () => {},
        onError: onSubError,
        onEnd: onSubEnd
      }).then(transportInstance => {
        transport = transportInstance
      }).catch(onSubError)
    })
  }

  getDefaultTransfer = () => {
    const transfer = this.props.transfer
    if (this.newPath) {
      const modifiedTransfer = {
        ...transfer,
        toPath: this.newPath,
        isRenamed: true
      }
      return modifiedTransfer
    }
    return transfer
  }

  // Handle file transfers in parallel batches
  transferFiles = async (files, batch, transfer) => {
    if (this.onCancel) {
      return
    }

    const { fromPath } = transfer

    // Process files in batches
    for (let i = 0; i < files.length; i += batch) {
      if (this.onCancel) {
        return
      }

      const batchFiles = files.slice(i, i + batch)
      const promises = batchFiles.map(({ file, destination }) => {
        if (this.onCancel) {
          return Promise.resolve(0)
        }

        const fromItemPath = fileEntryPath({ type: transfer.typeFrom, path: fromPath, name: file.name })

        const itemTransfer = {
          ...transfer,
          fromPath: fromItemPath,
          toPath: destination,
          fromFile: file
        }

        return this.transferFileAsSubTransfer(itemTransfer)
      })

      await finishFolderBatch(promises)
    }
  }

  // Handle folder transfers sequentially to prevent concurrency explosion
  transferFolders = async (folders, batch, transfer) => {
    if (this.onCancel) {
      return
    }

    const { fromPath } = transfer

    // Step 1: Create all folders concurrently in batches
    for (let i = 0; i < folders.length; i += batch) {
      if (this.onCancel) {
        return
      }

      const batchFolders = folders.slice(i, i + batch)
      const createFolderPromises = batchFolders.map(({ file, destination }) => {
        // Create folder itself (don't process contents)
        const createTransfer = {
          ...transfer,
          toPath: destination,
          fromFile: file
        }

        return this.mkdir(createTransfer)
      })

      // Create all folders in this batch concurrently
      await finishFolderBatch(createFolderPromises)
    }

    // Step 2: Process contents of each folder sequentially
    for (const { file, destination } of folders) {
      if (this.onCancel) {
        return
      }

      const fromItemPath = fileEntryPath({ type: transfer.typeFrom, path: fromPath, name: file.name })

      const itemTransfer = {
        ...transfer,
        fromPath: fromItemPath,
        toPath: destination,
        fromFile: file
      }

      // Transfer folder contents (set createFolder = false since we already created it)
      await this.transferFolderRecursive(itemTransfer, false)
    }
  }

  // Main recursive function using the separate handlers
  transferFolderRecursive = async (transfer = this.getDefaultTransfer(), createFolder = true) => {
    if (this.onCancel) {
      return
    }
    const {
      fromPath,
      typeFrom,
      tabId,
      toFile,
      isRenamed
    } = transfer

    if (createFolder && (!toFile || isRenamed)) {
      const folderCreated = await this.mkdir(transfer)
      if (!folderCreated) {
        return
      }
    }

    const list = await this.list(typeFrom, fromPath, tabId)
    const smallFilesBatch = 30
    const BigFilesBatch = 3
    const foldersBatch = 50

    const {
      folders,
      smallFiles,
      largeFiles
    } = planFtpFolder(list, transfer.toPath, {
      windows: isWin && transfer.typeTo === typeMap.local,
      mac: isMac && transfer.typeTo === typeMap.local
    })

    // Process files with parallel batching
    await this.transferFiles(smallFiles, smallFilesBatch, transfer)
    await this.transferFiles(largeFiles, BigFilesBatch, transfer)

    // Process folders sequentially
    await this.transferFolders(folders, foldersBatch, transfer)
  }

  onError = (e) => {
    const up = {
      status: 'exception',
      error: e.message
    }
    this.onEnd(up)
    window.store.onError(e)
  }

  mkdir = async (transfer = this.props.transfer) => {
    const {
      typeTo,
      toPath,
      tabId
    } = transfer
    if (typeTo === typeMap.local) {
      return window.fs.mkdir(toPath)
        .then(() => true)
        .catch(() => false)
    }
    const sftp = refs.get('sftp-' + tabId).sftp
    // FTP ensureDir accepts existing directories. Surface a rejected
    // destination instead of treating it as a successful empty upload.
    await sftp.mkdir(toPath)
    return true
  }

  render () {
    return null
  }
}
