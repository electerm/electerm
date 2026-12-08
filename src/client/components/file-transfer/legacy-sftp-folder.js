import resolve from '../../common/resolve.js'
import sanitizeFilename from '../../common/sanitize-filename.js'

export function shouldRetryLegacyFolder (error, serverHandlesFolders, isDownload, file) {
  return error?.message === 'Unable to exec' && !serverHandlesFolders && isDownload && file?.isDirectory
}

async function localEntry (fs, path) {
  try {
    return await fs.lstatAsync(path)
  } catch (error) {
    // Older web servers serialize only the filesystem error message.
    if (error.code !== 'ENOENT' && !/^ENOENT:/.test(error.message)) throw error
  }
}

// Older servers can transfer individual files and expose mkdir/lstat/rename
// through the local filesystem RPC. Stage each file before merging it.
export async function downloadLegacyFolder (remotePath, localPath, { fs, list, download, cancelled, uniqueId }) {
  async function visit (remote, local) {
    if (cancelled()) return
    const entries = await list(remote)
    const names = new Set()
    const planned = []
    for (const entry of entries) {
      if (entry.name === '.' || entry.name === '..') continue
      if (!entry.name || /[/\0]/.test(entry.name)) throw new Error(`Invalid SFTP filename: ${entry.name}`)
      const mode = entry.mode & 0o170000
      const directory = mode ? mode === 0o040000 : entry.type === 'd'
      const regular = mode ? mode === 0o100000 : entry.type === '-'
      if (!directory && !regular) {
        throw new Error(`Unsupported SFTP file type: ${entry.name}`)
      }
      const name = sanitizeFilename(entry.name)
      if (names.has(name)) throw new Error(`Duplicate destination name: ${name}`)
      names.add(name)
      planned.push({ entry, name, directory })
    }
    if (cancelled()) return
    const dir = await localEntry(fs, local)
    if (!dir) await fs.mkdir(local)
    else if (dir.isSymbolicLink || !dir.isDirectory) throw new Error(`Destination is not a directory: ${local}`)
    const existingNames = new Set(await fs.readdirAsync(local))
    for (const { entry, name, directory } of planned) {
      if (cancelled()) return
      const from = remote.replace(/\/?$/, '/') + entry.name
      const to = resolve(local, name)
      const target = await localEntry(fs, to)
      // A successful lookup for a name absent from the original directory
      // means that a case/normalization/short-name alias would be overwritten.
      if (target && !existingNames.has(name)) throw new Error(`Duplicate destination name: ${name}`)
      if (directory) {
        await visit(from, to)
        continue
      }
      if (target && (target.isSymbolicLink || (target.mode & 0o170000) !== 0o100000)) {
        throw new Error(`Destination is not a regular file: ${to}`)
      }
      const temporary = resolve(local, '.electerm-' + uniqueId())
      const fd = await fs.openCustom(temporary, 'wx', 0o600)
      let renamed = false
      try {
        await fs.closeCustom(fd)
        await download(from, temporary, entry)
        if (!cancelled()) {
          await fs.rename(temporary, to)
          renamed = true
        }
      } finally {
        if (!renamed) await fs.unlink(temporary)
      }
    }
  }
  await visit(remotePath, localPath)
}
