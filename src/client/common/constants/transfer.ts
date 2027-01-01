import { buildConst } from '../build-const.ts'

export const maxEditFileSize = 1024 * 3000
export const sftpRetryInterval = 3000
export const maxTransport = 5
export const maxSftpHistory = 20
export const zmodemTransferPackSize = 1024 * 8

export const fileTypeMap = {
  link: 'l',
  directory: 'd'
} as const

export const typeMap = buildConst([
  'remote',
  'local'
])

export const transferTypeMap = buildConst([
  'download',
  'upload',
  'remote',
  'local',
  'compressAndDownload',
  'compressAndUpload'
])

export const fileOperationsMap = buildConst([
  'cp',
  'mv'
])

export const fileActions = {
  cancel: 'cancel',
  skip: 'skip',
  skipAll: 'skipAll',
  mergeOrOverwrite: 'mergeOrOverwrite',
  rename: 'rename',
  mergeOrOverwriteAll: 'mergeOrOverwriteAll',
  renameAll: 'renameAll'
} as const

export const instSftpKeys = [
  'connect',
  'list',
  'listPage',
  'acceptDirectory',
  'discardDirectory',
  'download',
  'upload',
  'mkdir',
  'getFolderSize',
  'getHomeDir',
  'rmdir',
  'stat',
  'lstat',
  'chmod',
  'rename',
  'rm',
  'touch',
  'readlink',
  'realpath',
  'mv',
  'cp',
  'readFile',
  'uploadClipboardImage',
  'writeFile',
  'openWithDefaultApp'
] as const

export type FileAction = keyof typeof fileActions
export type TransferType = keyof typeof transferTypeMap
export type SftpOperation = typeof instSftpKeys[number]
