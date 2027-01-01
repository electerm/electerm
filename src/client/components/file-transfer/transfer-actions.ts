import { typeMap, transferTypeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath } from '../../common/resolve.ts'
import { tagFilename } from '../../common/sanitize-filename.ts'
import generate from '../../common/uid.ts'
import { getFolderFromFilePath } from '../sftp/file-read.ts'
import type { FileTransfer } from '../../models/transfer'

export function renameTarget (path: string, isRemote: boolean) {
  const parts = getFolderFromFilePath(path, isRemote)
  const newName = tagFilename(parts, `(rename-${generate()})`)
  const newPath = isRemote
    ? path.slice(0, path.lastIndexOf('/') + 1) + newName
    : fileEntryPath({ type: typeMap.local, path: parts.path, name: newName })
  return { newPath, newName }
}

// Both a top-level job and each file inside an FTP folder use the
// destination's mode on overwrite, falling back to the source's mode.
export function transferChannel (transfer: FileTransfer, fromFile = transfer.fromFile, toPath = transfer.toPath) {
  const { typeFrom, fromPath, toFile = {} } = transfer
  const upload = typeFrom === typeMap.local
  return {
    action: upload ? transferTypeMap.upload : transferTypeMap.download,
    localPath: upload ? fromPath : toPath,
    remotePath: upload ? toPath : fromPath,
    options: { mode: toFile.mode || fromFile?.mode }
  }
}
