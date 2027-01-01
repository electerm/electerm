/**
 * file info related functions
 */

import generate from '../../common/uid.ts'
import { remoteStatTimes } from '../../common/time.ts'
import { fileSeparator, isWslDistroRoot } from '../../common/resolve.ts'
import type { FileStat, LinkStat } from '../../types/filesystem'
import type { SftpOperations } from '../../types/sftp'

export const getFileExt = (fileName: string) => {
  if (/^\\\\(?:wsl\$|wsl\.localhost)\\/.test(fileName)) {
    return {
      base: fileName,
      ext: ''
    }
  }
  const sep = '.'
  const arr = fileName.split(sep)
  const len = arr.length
  if (len === 1) {
    return {
      base: fileName,
      ext: ''
    }
  }
  return {
    base: arr.slice(0, len - 1).join(sep),
    ext: arr[len - 1] || ''
  }
}

const modeDirectoryMask = 0o170000
const modeDirectoryValue = 0o040000

// Native stats expose methods, serialized stats flags, and some servers
// only provide a file type or mode.
interface EntryKind {
  isDirectory?: boolean | (() => boolean)
  isSymbolicLink?: boolean | (() => boolean)
  type?: string | number
  mode?: number
}

const toIsDirectory = (stat: EntryKind) => {
  if (!stat) {
    return false
  }

  if (typeof stat.isDirectory === 'function') {
    return stat.isDirectory()
  }

  if (typeof stat.isDirectory === 'boolean') {
    return stat.isDirectory
  }

  if (typeof stat.type === 'string') {
    return stat.type === 'd'
  }

  if (typeof stat.type === 'number') {
    return stat.type === 2
  }

  if (typeof stat.mode === 'number') {
    return (stat.mode & modeDirectoryMask) === modeDirectoryValue
  }

  return false
}

const toIsSymbolicLink = (stat: EntryKind) => {
  if (!stat) {
    return false
  }

  if (typeof stat.isSymbolicLink === 'function') {
    return stat.isSymbolicLink()
  }

  if (typeof stat.isSymbolicLink === 'boolean') {
    return stat.isSymbolicLink
  }

  if (typeof stat.type === 'string') {
    return stat.type === 'l'
  }

  if (typeof stat.type === 'number') {
    return stat.type === 3
  }

  return false
}

export const getFolderFromFilePath = (filePath: string, isRemote: boolean) => {
  const sep = fileSeparator(isRemote ? 'remote' : 'local')
  const arr = filePath.split(sep)
  const len = arr.length
  const windows = sep === '\\'
  const isWinDisk = windows && filePath.endsWith(sep)
  const isWslRoot = windows && isWslDistroRoot(filePath)
  const rootChild = !windows && len === 2 && arr[0] === ''
  const path = (rootChild || isWinDisk || isWslRoot)
    ? '/'
    : arr.slice(0, len - 1).join(sep)
  const name = isWinDisk
    ? filePath.replace(sep, '')
    : isWslRoot
      ? filePath
      : arr[len - 1]

  return {
    path,
    name,
    ...getFileExt(name)
  }
}

function toMs (ms: number, date?: Date | string) {
  const n = Number(ms)
  if (Number.isFinite(n)) return n
  const d = Number(date)
  return Number.isFinite(d) ? d : 0
}

const toFileInfo = (filePath: string, statr: FileStat, stat: LinkStat) => {
  return {
    size: stat.size,
    accessTime: toMs(stat.atimeMs, stat.atime),
    modifyTime: toMs(stat.mtimeMs, stat.mtime),
    mode: stat.mode,
    owner: stat.uid,
    group: stat.gid,
    type: 'local' as const,
    ...getFolderFromFilePath(filePath, false),
    id: generate(),
    isDirectory: toIsDirectory(statr),
    isSymbolicLink: toIsSymbolicLink(stat)
  }
}

export const getLocalFileInfo = async (filePath: string) => {
  // stat follows symlinks (gives the real folder/file type of the target),
  // lstat describes the entry itself (size/mode/time of the link). Two
  // independent calls, so do not pay two round trips in a row for them.
  if (!window.fs.statAsync || !window.fs.lstatAsync) throw new Error('File access unavailable')
  const [statr, stat] = await Promise.all([
    window.fs.statAsync(filePath),
    window.fs.lstatAsync(filePath)
  ])
  return toFileInfo(filePath, statr, stat)
}

// Same shape, built from the merged entry object returned by
// `fs.readdirStatAsync` (one round trip for the whole directory).
export const getLocalFileInfoFromStat = (filePath: string, stat: LinkStat) => {
  return toFileInfo(filePath, stat, stat)
}

export const getRemoteFileInfo = async (sftp: Pick<SftpOperations, 'stat'>, filePath: string) => {
  const stat = await sftp.stat(filePath)
  return {
    size: stat.size,
    ...remoteStatTimes(stat),
    mode: stat.mode,
    group: stat.gid,
    owner: stat.uid,
    type: 'remote' as const,
    ...getFolderFromFilePath(filePath, true),
    id: generate(),
    isDirectory: toIsDirectory(stat)
  }
}
