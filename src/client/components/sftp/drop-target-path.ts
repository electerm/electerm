import { fileSeparator, isWslDistroRoot, joinPosixEntry } from '../../common/resolve.ts'
import safeJoin from '../../common/safe-join.ts'
import sanitizeFilename from '../../common/sanitize-filename.ts'
import type { Side, TransferFile } from '../../models/transfer'

export interface DropTarget extends TransferFile {
  isParent?: boolean
}

// One entry of its folder, also on a system that splits names at "\".
const isEntryName = (name: string) => !name.includes('/') && !name.includes('\0') && !name.split('\\').some(part => part === '..' || part === '.')

// A copy or move on one side finds the name on that file system already, so
// cleaning it would only rename the file. Uploads, downloads and anything that
// goes to Windows are still cleaned.
export function getTargetName (name: string, typeFrom: Side, typeTo: Side, folder: string) {
  const windows = typeTo === 'local' ? fileSeparator(typeTo) === '\\' : /^\/[a-z]:($|\/)/i.test(folder)
  return typeFrom === typeTo && !windows && name && isEntryName(name)
    ? name
    : sanitizeFilename(name)
}

export function getDropTargetPath ({ path, name, isDirectory, isParent }: DropTarget, currentPath: string, isWindowsLocal: boolean) {
  // The root parent row has an empty name. The virtual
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
  if (useCurrent) return target
  if (isWindowsLocal && base === '/' && isWslDistroRoot(name)) return name
  if (isWindowsLocal) return safeJoin(base ?? '', name)
  // This is an existing directory, not the name of the incoming file.
  // Never redirect a drop into a different folder by sanitizing its name.
  if (!isEntryName(name)) return null
  return joinPosixEntry(base, name)
}
