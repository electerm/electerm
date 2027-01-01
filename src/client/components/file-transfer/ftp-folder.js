import { typeMap } from '../../common/constants/transfer.js'
import { fileEntryPath } from '../../common/resolve.js'
import { isMac, isWin } from '../../common/platform.js'
import planFtpFolder from './plan-ftp-folder.js'
import { transferChannel } from './transfer-actions.js'

export function transferFtpFile (sftp, transfer, onBytes) {
  const { action, ...channel } = transferChannel(transfer)
  const { size } = transfer.fromFile
  return new Promise((resolve, reject) => {
    let transport
    const destroy = () => {
      transport?.destroy()
      transport = null
    }
    const onError = error => {
      destroy()
      reject(error)
    }
    sftp[action]({
      ...channel,
      onData: () => {},
      onError,
      onEnd: () => {
        if (size) onBytes(size)
        destroy()
        resolve()
      }
    }).then(instance => {
      transport = instance
    }).catch(onError)
  })
}

// The folder is the only queue entry that prevents a tab move. Keep it
// there until every operation already started in this batch has settled.
async function finishFolderBatch (tasks) {
  const results = await Promise.allSettled(tasks)
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

function childTransfer (transfer, { file, destination }) {
  return {
    ...transfer,
    fromPath: fileEntryPath({ type: transfer.typeFrom, path: transfer.fromPath, name: file.name }),
    toPath: destination,
    fromFile: file
  }
}

export async function transferFtpFiles (job, files, batch, transfer) {
  for (let i = 0; i < files.length; i += batch) {
    if (job.onCancel) return
    await finishFolderBatch(files.slice(i, i + batch).map(item => {
      return job.onCancel ? Promise.resolve(0) : job.transferFileAsSubTransfer(childTransfer(transfer, item))
    }))
  }
}

export async function transferFtpFolders (job, folders, batch, transfer) {
  // Create siblings in parallel, then recurse sequentially to bound concurrency.
  for (let i = 0; i < folders.length; i += batch) {
    if (job.onCancel) return
    await finishFolderBatch(folders.slice(i, i + batch).map(({ file, destination }) => {
      return job.mkdir({ ...transfer, toPath: destination, fromFile: file })
    }))
  }
  for (const item of folders) {
    if (job.onCancel) return
    await job.transferFolderRecursive(childTransfer(transfer, item), false)
  }
}

export async function transferFtpFolder (job, transfer, createFolder) {
  if (job.onCancel) return
  const { fromPath, typeFrom, tabId, toFile, isRenamed } = transfer
  if (createFolder && (!toFile || isRenamed)) {
    const folderCreated = await job.mkdir(transfer)
    if (!folderCreated) return
  }
  const list = await job.list(typeFrom, fromPath, tabId)
  const { folders, smallFiles, largeFiles } = planFtpFolder(list, transfer.toPath, {
    windows: isWin && transfer.typeTo === typeMap.local,
    mac: isMac && transfer.typeTo === typeMap.local
  })
  await job.transferFiles(smallFiles, 30, transfer)
  await job.transferFiles(largeFiles, 3, transfer)
  await job.transferFolders(folders, 50, transfer)
}
