import resolve, { joinPosixEntry } from '../../common/resolve.js'
import safeJoin from '../../common/safe-join.js'
import sanitizeFilename from '../../common/sanitize-filename.js'

// Windows may create an 8.3 alias as a sibling is written, even if the
// directory was empty during planning. Escape the numeric tilde suffix
// before checking for duplicates so e.g. PACKAG~1.JSO cannot address
// package-lock.json or silently collide with a literal PACKAG_1.JSO.
function windowsName (source) {
  const name = sanitizeFilename(source)
  if (!/^[^.]{1,8}(?:\.[^.]{1,3})?$/.test(name)) return name
  return name.replace(/^([^.]{1,6})~(?=\d+(?:\.|$))/, '$1_')
}

// Check all siblings together before splitting them into parallel batches.
// A file and a directory can also end up with the same sanitized name.
export default function planFtpFolder (entries, toPath, { windows, mac } = {}) {
  const join = windows ? resolve : joinPosixEntry
  const destinations = new Set()
  const folders = []
  const smallFiles = []
  const largeFiles = []
  for (const file of entries) {
    const destination = safeJoin(toPath, windows ? windowsName(file.name) : file.name, join)
    // Use a conservative comparison on local Windows and macOS volumes.
    // Keep the actual path unchanged for the transfer.
    const key = windows || mac ? destination.normalize('NFD').toUpperCase().normalize() : destination
    if (destinations.has(key)) {
      throw new Error(`Duplicate FTP destination: ${destination}`)
    }
    destinations.add(key)
    const item = { file, destination }
    if (file.isDirectory) {
      folders.push(item)
    } else if (file.size < 1024 * 1024) {
      smallFiles.push(item)
    } else {
      largeFiles.push(item)
    }
  }
  return { folders, smallFiles, largeFiles }
}
