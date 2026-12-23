import { isWin } from './platform.js'

/**
 * smart resolve function
 * @param {String} basePath
 * @param {String} nameOrDot
 * @return {String}
 */

export const isWslPath = (path) => /^\\\\(?:wsl\$|wsl\.localhost)\\/.test(path)

export const isWslDistroRoot = (path) => {
  const trimmed = path.replace(/\\$/, '')
  return /^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+$/.test(trimmed)
}

export default function resolve (basePath, nameOrDot) {
  // Callers can hand this a value that is not a path yet (a session path that
  // is still loading, a missing tab option, ...). Reading `.includes` off it
  // used to throw and take the whole renderer down with a white screen, so
  // anything that is not a string is treated as an empty path here.
  const base = typeof basePath === 'string' ? basePath : ''
  const name = typeof nameOrDot === 'string' ? nameOrDot : ''
  const hasWinDrive = (path) => /^[a-zA-Z]:/.test(path)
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

// Remote directory listings use POSIX components. A colon or backslash in
// the basename is literal, even if it resembles a Windows drive or path.
export function droppedFilePath ({ type, path, name }) {
  if (type === 'remote' && !/^[a-z]:[\\/]/i.test(path)) {
    return path.endsWith('/') ? path + name : path + '/' + name
  }
  return resolve(path, name)
}

export const osResolve = (...args) => {
  return window.pre.resolve(...args)
}

// The second launch can have a different working directory or Windows drive.
// On Unix the filesystem must resolve symlinks before any following '..'.
export function resolveLaunchFile (file, cwd) {
  if (!cwd || !file) return file
  if (isWin) {
    return /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(file) ? file : osResolve(cwd, file)
  }
  return file.startsWith('/') ? file : cwd + (cwd.endsWith('/') ? '' : '/') + file
}
