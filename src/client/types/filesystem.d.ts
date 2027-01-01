// Metadata crosses both the desktop message port and JSON web transports.
interface Metadata {
  size: number
  mode: number
  uid: number
  gid: number
  atimeMs: number
  mtimeMs: number
  atime?: Date | string
  mtime?: Date | string
}

export interface FileStat extends Metadata {
  isDirectory: boolean
}

export interface LinkStat extends FileStat {
  isSymbolicLink: boolean
}

export interface CustomStat extends Metadata {
  isD: boolean
  isF: boolean
}

export interface CallbackStat extends CustomStat {
  isDirectory(): boolean
  isFile(): boolean
}

type Mode = string | number
interface KeyOptions {
  type?: string
  bits?: number | string
  dir?: string
  fileName?: string
  comment?: string
  passphrase?: string
}
interface GeneratedKey {
  privateKeyPath: string
  publicKeyPath: string
  privateKey: string
  publicKey: string
  passphraseProtected: boolean
  dir: string
  type: string
}

export interface FileCommands {
  run(command: string): string
  runWinCmd(command: string): { stdout: string, stderr: string }
  access(path: string, mode?: number): void
  statAsync(path: string): FileStat
  lstatAsync(path: string): LinkStat
  cp(source: string, destination: string): void
  mv(source: string, destination: string): boolean
  mkdir(path: string, mode?: Mode | { mode?: Mode, recursive?: boolean }): string | undefined
  touch(path: string): void
  chmod(path: string, mode: Mode): void
  rename(source: string, destination: string): void
  unlink(path: string): void
  rmrf(path: string): void
  readdirAsync(path: string): string[]
  readdirStatAsync(path: string): (LinkStat & { name: string })[]
  readFile(path: string): string
  readFileAsBase64(path: string): string
  // The web transport uses JSON. Binary transfer chunks go through writeCustom.
  writeFile(path: string, content: string, mode?: Mode): boolean
  openFile(path: string): void
  exists(path: string): boolean
  readdir(path: string): string[]
  realpath(path: string): string
  statCustom(path: string): CustomStat
  openCustom(path: string, flags: Mode, mode?: Mode): number
  readCustom(fd: number, bufferLength: number, offset: number, length: number, position: number | null): { n: number, newArr: string }
  closeCustom(fd: number): boolean
  writeCustom(fd: number, encoded: string): number
  publishFile(source: string, destination: string): void
  getFolderSize(path: string): { size: number, count: number }
  generateSshKeyPair(options?: KeyOptions): GeneratedKey
  saveIconFromUrl(url: string): string
}

export type FileOperations = {
  [K in keyof FileCommands]: (...args: Parameters<FileCommands[K]>) => Promise<ReturnType<FileCommands[K]>>
}

export type FileRequest = {
  [K in keyof FileCommands]: { action: 'fs', func: K, args: Parameters<FileCommands[K]> }
}[keyof FileCommands]
