import normalizeRemotePath from './normalize-remote-path.ts'
import { isWin } from './platform.ts'

// Older terminal drops can omit the pane type or supply an unvalidated value.
interface FileEntry {
  type?: unknown
  path: unknown
  name?: string
}

export const isWslPath = (path: string) => /^\\\\(?:wsl\$|wsl\.localhost)\\/.test(path)

export const isWslDistroRoot = (path: string) => {
  const trimmed = path.replace(/\\$/, '')
  return /^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+$/.test(trimmed)
}

export default function resolve (basePath: unknown, nameOrDot: unknown) {
  // Callers can hand this a value that is not a path yet (a session path that
  // is still loading, a missing tab option, ...). Reading `.includes` off it
  // used to throw and take the whole renderer down with a white screen, so
  // anything that is not a string is treated as an empty path here.
  const base = typeof basePath === 'string' ? basePath : ''
  const name = typeof nameOrDot === 'string' ? nameOrDot : ''
  const hasWinDrive = (path: string) => /^[a-zA-Z]:/.test(path)
  // In a unix folder a backslash is part of the file name, like in systemd's
  // dev-disk-by\x2duuid.swap. /C:\ is how SFTP shows a Windows drive.
  const isUnix = base.startsWith('/') && !/^\/[a-zA-Z]:/.test(base)
  const isWin = hasWinDrive(name) || (
    !isUnix && (base.includes('\\') || name.includes('\\') || hasWinDrive(base))
  )
  const sep = isWin ? '\\' : '/'
  if (/^[a-zA-Z]:/.test(name)) {
    return name.replace(/^\//, '').replace(/\//g, sep)
  }
  if (name.startsWith('/')) {
    return name
  }
  if (name.startsWith('\\\\')) {
    return name
  }
  if (name === '..') {
    if (isWslDistroRoot(base)) {
      return '/'
    }
    const baseEndsWithSep = base.endsWith(sep)
    const parts = base.split(sep)
    if (parts.length > 1) {
      parts.pop()
      if (isWin && parts.length === 1) {
        return baseEndsWithSep ? '/' : parts.join(sep)
      }
      return parts.join(sep) || '/'
    }
    return '/'
  }
  if (isWslDistroRoot(base) && !base.endsWith(sep)) {
    return base + sep + name
  }
  const result = base.endsWith(sep) ? base + name : base + sep + name
  return isWin && result.length === 3 && result.endsWith(':\\') ? '/' : result
}

export function fileSeparator (type: unknown) {
  if (type !== 'local') return '/'
  return globalThis.window?.pre?.sep || (isWin ? '\\' : '/')
}

// A directory entry is a single name, even when it looks like a drive or
// UNC path. Only the local Windows pane has a drive and WSL picker at /.
export function fileEntryPath ({ type, path, name = '' }: FileEntry) {
  if (fileSeparator(type) === '\\') return resolve(path, name)
  return joinPosixEntry(path, name)
}

export function joinPosixEntry (path: unknown, name: string) {
  if (typeof path !== 'string') return '/' + name
  return path.endsWith('/') ? path + name : path + '/' + name
}

// The create and rename fields also accept absolute paths. A leading slash
// is unambiguous, whereas a drive or UNC prefix can be a literal basename.
export function fileInputPath (type: 'local' | 'remote', path: unknown, name: string) {
  if (name.startsWith('/')) return name
  if (type === 'remote' && /^[a-z]:\//i.test(name)) return normalizeRemotePath(name)!
  return fileEntryPath({ type, path, name })
}

export function parentDirectory (path: unknown, type: 'local' | 'remote') {
  if (fileSeparator(type) === '\\') return resolve(path, '..')
  if (typeof path !== 'string') return '/'
  const end = path.replace(/\/+$/, '').lastIndexOf('/')
  return end > 0 ? path.slice(0, end) : '/'
}

export const osResolve = (...args: string[]) => {
  return window.pre.resolve(...args)
}

// The second launch can have a different working directory or Windows drive.
// On Unix the filesystem must resolve symlinks before any following '..'.
export function resolveLaunchFile (file: string, cwd?: string) {
  if (!cwd || !file) return file
  if (isWin) {
    return /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(file) ? file : osResolve(cwd, file)
  }
  return file.startsWith('/') ? file : cwd + (cwd.endsWith('/') ? '' : '/') + file
}
