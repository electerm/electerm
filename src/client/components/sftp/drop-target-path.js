import safeJoin from '../../common/safe-join.js'

export function getDropTargetPath ({ path, name, isDirectory, isParent }, currentPath, isWindowsLocal) {
  // The parent of /work is parsed as two empty components. The virtual
  // blank row also has no name, but only that row targets the open folder.
  if (isParent && !name) return isWindowsLocal ? null : '/'
  // Files and empty rows target the open directory. Keep its full path intact.
  const useCurrent = !isDirectory || !name
  const target = useCurrent ? currentPath || path || '/' : name
  // On Windows "/" is the drive picker, not a writable directory.
  if (isWindowsLocal && target === '/') {
    return null
  }
  // A drive-like child name can lose its path during listing. Only the
  // parent row is relative to a directory other than the open one.
  const base = isParent ? path : currentPath
  if (isWindowsLocal && (useCurrent || !base || base === '/') && /^[a-z]:[\\/]?$/i.test(target)) {
    return target.slice(0, 2) + '\\'
  }
  return useCurrent ? target : safeJoin(base, name)
}
