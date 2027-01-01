import { typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath } from '../../common/resolve.ts'
import { isMac, isWin } from '../../common/platform.ts'
import planFtpFolder, { type PlannedEntry } from './plan-ftp-folder.ts'
import { transferChannel } from './transfer-actions.ts'
import type { FileTransfer } from '../../models/transfer'
import type { SftpOperations, TransferDirection, TransferHandle } from '../../types/sftp'
import type TransportAction from './transfer'

export type FtpChild = FileTransfer & { fromFile: PlannedEntry['file'] }
export type FtpFolder = FileTransfer & { isRenamed?: boolean }
type FolderJob = Pick<TransportAction,
  'onCancel' | 'list' | 'mkdir' | 'transferFileAsSubTransfer' | 'transferFiles' | 'transferFolders' | 'transferFolderRecursive'
>

export function transferFtpFile (
  sftp: Pick<SftpOperations, TransferDirection>, transfer: FtpChild, onBytes: (size: number) => void
) {
  const { action, ...channel } = transferChannel(transfer)
  const { size } = transfer.fromFile
  return new Promise<void>((resolve, reject) => {
    let transport: TransferHandle | null = null
    const destroy = () => {
      transport?.destroy()
      transport = null
    }
    const onError = (error: unknown) => {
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
async function finishFolderBatch (tasks: Promise<unknown>[]) {
  const results = await Promise.allSettled(tasks)
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

function childTransfer (transfer: FtpFolder, { file, destination }: PlannedEntry): FtpChild {
  return {
    ...transfer,
    fromPath: fileEntryPath({ type: transfer.typeFrom, path: transfer.fromPath, name: file.name }),
    toPath: destination,
    fromFile: file
  }
}

export async function transferFtpFiles (job: FolderJob, files: readonly PlannedEntry[], batch: number, transfer: FtpFolder) {
  for (let i = 0; i < files.length; i += batch) {
    if (job.onCancel) return
    await finishFolderBatch(files.slice(i, i + batch).map(item => {
      return job.onCancel ? Promise.resolve(0) : job.transferFileAsSubTransfer(childTransfer(transfer, item))
    }))
  }
}

export async function transferFtpFolders (job: FolderJob, folders: readonly PlannedEntry[], batch: number, transfer: FtpFolder) {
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

export async function transferFtpFolder (job: FolderJob, transfer: FtpFolder, createFolder: boolean) {
  if (job.onCancel) return
  const { fromPath, typeFrom, tabId, toFile, isRenamed } = transfer
  if (createFolder && (!toFile || isRenamed)) {
    const folderCreated = await job.mkdir(transfer)
    if (!folderCreated) return
  }
  const list = await job.list(typeFrom, fromPath, tabId)
  if (!list) throw new Error(`Unable to list directory: ${fromPath}`)
  const { folders, smallFiles, largeFiles } = planFtpFolder(list, transfer.toPath, {
    windows: isWin && transfer.typeTo === typeMap.local,
    mac: isMac && transfer.typeTo === typeMap.local
  })
  await job.transferFiles(smallFiles, 30, transfer)
  await job.transferFiles(largeFiles, 3, transfer)
  await job.transferFolders(folders, 50, transfer)
}
