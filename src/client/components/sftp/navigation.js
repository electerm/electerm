import { typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath, parentDirectory } from '../../common/resolve.ts'
import normalizeRemotePath from '../../common/normalize-remote-path.ts'
import { synchronizedPaths } from './synchronized-browsing.js'

export function browseTarget (state, type, name, paired) {
  if (!paired) {
    const path = state[type + 'Path']
    if (!path) return
    const next = name === undefined ? parentDirectory(path, type) : fileEntryPath({ type, path, name })
    if (next !== path) return { path: next }
    return
  }
  const paths = synchronizedPaths(state.localPath, state.remotePath, name)
  if (!paths) return { warning: name ?? '..' }
  return { path: paths.remote, paired: { localPath: paths.local, source: type } }
}

export async function expandPath (path) {
  const prefix = /^%([^%]+)%/
  const match = prefix.exec(path)
  if (!match) return path
  const value = await window.pre.runGlobalAsync('getEnv', match[1])
  return value ? path.replace(prefix, value) : path
}

export function addressPath (type, path, current) {
  // An unchanged address is already a literal path, including backslashes
  // in Unix entry names. Only normalize newly typed remote addresses.
  if (type === typeMap.remote) return path === current ? path : normalizeRemotePath(path)
  if (path.length > 1 && path.endsWith('/') && !/^[a-zA-Z]:\/$/.test(path)) {
    return path.replace(/\/+$/, '')
  }
  return path
}
