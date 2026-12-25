import { fileEntryPath, fileSeparator, parentDirectory } from '../../common/resolve.js'

// Only the parent row/button can request a parent. A name supplied by a
// server must be a single, literal directory entry on both filesystems.
export function synchronizedPaths (local, remote, name) {
  if (!local || !remote) return null
  if (name === undefined) {
    const localParent = parentDirectory(local, 'local')
    const remoteParent = parentDirectory(remote, 'remote')
    if (localParent === local || remoteParent === remote) return null
    return { local: localParent, remote: remoteParent }
  }
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) return null
  // Windows "/" lists drives and WSL distributions. Don't interpret a
  // remote name as a drive, UNC path or an alias for a different folder.
  if (fileSeparator('local') === '\\' && (local === '/' || /[\\:]|[. ]$/.test(name))) return null
  return {
    local: fileEntryPath({ type: 'local', path: local, name }),
    remote: fileEntryPath({ type: 'remote', path: remote, name })
  }
}
