import safeJoin from '../../common/safe-join.js'

// Check all siblings together before splitting them into parallel batches.
// A file and a directory can also end up with the same sanitized name.
export default function planFtpFolder (entries, toPath, caseInsensitive) {
  const destinations = new Set()
  const folders = []
  const smallFiles = []
  const largeFiles = []
  for (const file of entries) {
    const destination = safeJoin(toPath, file.name)
    // Use a conservative comparison on local Windows and macOS volumes.
    // Keep the actual path unchanged for the transfer.
    const key = caseInsensitive ? destination.normalize('NFD').toUpperCase().normalize() : destination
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
