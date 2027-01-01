import { typeMap, transferTypeMap } from '../../common/constants/transfer.js'
import { fileEntryPath } from '../../common/resolve.js'
import { tagFilename } from '../../common/sanitize-filename.js'
import generate from '../../common/uid.js'
import { getFolderFromFilePath } from '../sftp/file-read.js'

export function renameTarget (path, isRemote) {
  const parts = getFolderFromFilePath(path, isRemote)
  const newName = tagFilename(parts, `(rename-${generate()})`)
  const newPath = isRemote
    ? path.slice(0, path.lastIndexOf('/') + 1) + newName
    : fileEntryPath({ type: typeMap.local, path: parts.path, name: newName })
  return { newPath, newName }
}

// Both a top-level job and each file inside an FTP folder use the
// destination's mode on overwrite, falling back to the source's mode.
export function transferChannel (transfer, fromFile = transfer.fromFile, toPath = transfer.toPath) {
  const { typeFrom, fromPath, toFile = {} } = transfer
  const upload = typeFrom === typeMap.local
  return {
    action: upload ? transferTypeMap.upload : transferTypeMap.download,
    localPath: upload ? fromPath : toPath,
    remotePath: upload ? toPath : fromPath,
    options: { mode: toFile.mode || fromFile.mode }
  }
}
