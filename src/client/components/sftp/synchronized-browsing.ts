import { fileEntryPath, fileSeparator, parentDirectory } from '../../common/resolve.ts'

// Only the parent row/button can request a parent. A name supplied by a
// server must be a single, literal directory entry on both filesystems.
export function synchronizedPaths (local: string, remote: string, name?: string) {
  if (!local || !remote) return null
  const windows = fileSeparator('local') === '\\'
  // A typed or configured Windows directory can use either separator.
  // Keep "/" as the virtual drive picker and "C:" as the drive root.
  if (windows && local !== '/') {
    local = local.replaceAll('/', '\\').replace(/\\+$/, '')
    if (!local) return null
  }
  if (name === undefined) {
    const localParent = parentDirectory(local, 'local')
    const remoteParent = parentDirectory(remote, 'remote')
    if (localParent === local || remoteParent === remote) return null
    return { local: localParent, remote: remoteParent }
  }
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) return null
  // Windows "/" lists drives and WSL distributions. Don't interpret a
  // remote name as a drive, UNC path or an alias for a different folder.
  if (windows && (local === '/' || /[\\:]|[. ]$/.test(name))) return null
  return {
    local: fileEntryPath({ type: 'local', path: local, name }),
    remote: fileEntryPath({ type: 'remote', path: remote, name })
  }
}
