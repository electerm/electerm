import type { SftpOperation } from '../common/constants/transfer.ts'

export interface SftpAccount {
  fileRoute?: string
  username: string
  listPage?: boolean
  discardDirectory?: boolean
  canOpenFile?: boolean
}

// The pane forwards tab and session options along with the file subsystem settings.
interface ConnectOptions {
  terminalId?: string
  readyTimeout?: number
  requireSftp?: boolean
  enableSsh?: boolean
  encode?: string
  [option: string]: unknown
}

// Missing timestamps from the SSH fallback serialize as null over JSON.
interface FileTimes {
  modifyTime?: number | null
  rawModifyTime?: string
  accessTime?: number | null
}

interface RemoteEntry extends FileTimes {
  name: string
  type: string
  size?: number
  mode?: number
  owner?: number | string
  group?: number | string
  rights: { user: string, group: string, other: string }
}

type DirectoryPage =
  | { restart: true }
  | { restart?: false, items: RemoteEntry[], cursor: string | null }

interface RemoteStat extends FileTimes {
  // SSH servers may omit size and permissions independently.
  size?: number
  mode?: number
  uid?: number
  gid?: number
  atime?: number | null
  mtime?: number | null
  isDirectory?: boolean
}

type Mode = number | string

export interface TransferOptions {
  localPath: string
  remotePath: string
  isDirectory?: boolean
  options?: { mode?: Mode, chunkSize?: number, concurrency?: number }
  onData: (progress: number | { transferred: number, total: number | null }) => void
  onEnd: (result: { transferred?: number, size?: number, warnings?: string[] }) => void
  onError: (error: Error) => void
}

export interface TransferHandle {
  id: string
  pause(): void
  resume(): void
  destroy(): void
}

// The FTP, SFTP and SSH fallback implementations share one operation list.
export interface SftpCommands {
  connect(options: ConnectOptions, request?: { returnAccount?: boolean }): SftpAccount | 'ok'
  list(path: string): RemoteEntry[]
  listPage(path: string, cursor?: string | null, bulk?: boolean): DirectoryPage
  acceptDirectory(cursor: string | null): boolean
  discardDirectory(cursor: string): boolean
  download(options: TransferOptions): TransferHandle
  upload(options: TransferOptions): TransferHandle
  mkdir(path: string, options?: { mode?: Mode }): number | string
  getFolderSize(path: string): { size: number | string, count: number }
  getHomeDir(): string
  rmdir(path: string): number | string | undefined
  stat(path: string): RemoteStat
  lstat(path: string): RemoteStat
  chmod(path: string, mode: Mode): number | string
  rename(from: string, to: string): number | string
  rm(path: string): number | string
  touch(path: string): boolean | number | string
  readlink(path: string): string
  realpath(path: string): string
  mv(from: string, to: string): number
  cp(from: string, to: string): number
  readFile(path: string): string
  uploadClipboardImage(base64: string): string | null
  writeFile(path: string, text: string, mode?: Mode): 'ok' | { code: number, message: string } | undefined
  openWithDefaultApp(path: string, name: string): void
}

export type SftpOperations = {
  [K in SftpOperation]: (...args: Parameters<SftpCommands[K]>) => Promise<ReturnType<SftpCommands[K]>>
}

export type TransferDirection = 'download' | 'upload'
export type SftpCall = <K extends Exclude<SftpOperation, TransferDirection>> (
  func: K, args: Parameters<SftpCommands[K]>
) => Promise<ReturnType<SftpCommands[K]>>
