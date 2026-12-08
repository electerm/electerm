import resolve from '../../common/resolve.js'
import sanitizeFilename from '../../common/sanitize-filename.js'

export function shouldRetryLegacyFolder (error, serverHandlesFolders, isDownload, file) {
  return error?.message === 'Unable to exec' && !serverHandlesFolders && isDownload && file?.isDirectory
}

// Present the sequential retry as one transport to the queue, including the
// interval in which its next file socket is still opening.
export class LegacyFolderTransfer {
  abort = new AbortController()

  async checkpoint () {
    while (this.paused && !this.abort.signal.aborted) await this.paused
    this.abort.signal.throwIfAborted()
  }

  pause () {
    if (!this.paused) this.paused = new Promise(resolve => { this.release = resolve })
    this.child?.pause()
  }

  resume () {
    this.paused = null
    this.release?.()
    this.release = null
    this.child?.resume()
  }

  destroy () {
    if (this.abort.signal.aborted) return
    this.abort.abort()
    this.release?.()
    this.cancelChild?.()
  }

  async copy (open) {
    await this.checkpoint()
    const { signal } = this.abort
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      let finished = false
      const finish = error => {
        if (finished) return
        finished = true
        this.cancelChild = null
        this.child?.destroy()
        this.child = null
        if (error) reject(error)
        else resolve()
      }
      this.cancelChild = () => finish(signal.reason)
      open({ signal, onEnd: () => finish(), onError: finish }).then(child => {
        if (finished) return child.destroy()
        this.child = child
        if (this.paused) child.pause()
      }, finish)
    })
  }
}

async function validatedRoot (remote, lstat, list) {
  if (/^(?:\/+|\/?[A-Za-z]:\/+|\/[A-Za-z]:)$/.test(remote)) return remote
  const root = remote.replace(/\/+$/, '')
  let mode
  try {
    mode = (await lstat(root)).mode & 0o170000
  } catch (error) {
    // The older RPC passes the SFTP status message without its numeric code.
    if (!/unsupported|not supported/i.test(error.message)) throw error
  }
  if (mode === 0o040000) return root
  if (!mode) {
    const slash = root.lastIndexOf('/')
    const parent = slash < 0 ? '.' : root.slice(0, slash) || '/'
    const name = root.slice(slash + 1)
    const entry = (await list(parent)).find(entry => entry.name === name)
    const type = entry?.mode & 0o170000
    if (type ? type === 0o040000 : entry?.type === 'd') return root
  }
  throw new Error(`Source is not a directory: ${remote}`)
}

async function removeStagingDirectory (fs, path) {
  // An older server releases the destination handle shortly after destroy.
  // On Windows the directory may be busy until that close has completed.
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rmrf(path)
    } catch (error) {
      if (attempt >= 10 || !/^(EBUSY|EPERM|ENOTEMPTY)(:|$)/.test(error.code || error.message)) throw error
      await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
    }
  }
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
export async function downloadLegacyFolder (remotePath, localPath, { fs, list, lstat, download, control, uniqueId }) {
  async function visit (remote, local) {
    await control.checkpoint()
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
    await control.checkpoint()
    const dir = await localEntry(fs, local)
    if (!dir) await fs.mkdir(local)
    else if (dir.isSymbolicLink || !dir.isDirectory) throw new Error(`Destination is not a directory: ${local}`)
    const existingNames = new Set(await fs.readdirAsync(local))
    for (const { entry, name, directory } of planned) {
      await control.checkpoint()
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
      const staging = resolve(local, '.electerm-' + uniqueId())
      await fs.mkdir(staging, { mode: 0o700 })
      const temporary = resolve(staging, 'download')
      try {
        await control.checkpoint()
        await download(from, temporary, entry)
        await control.checkpoint()
        await fs.rename(temporary, to)
      } finally {
        await removeStagingDirectory(fs, staging)
      }
    }
  }
  await control.checkpoint()
  await visit(await validatedRoot(remotePath, lstat, list), localPath)
}
