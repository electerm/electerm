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

const permissionDenied = error => error.code === 3 || /permission denied|access denied/i.test(error.message)

async function remoteMode (path, lstat, listedMode) {
  try {
    return (await lstat(path)).mode ?? listedMode
  } catch (error) {
    // The older RPC passes the SFTP status message without its numeric code.
    if (listedMode !== undefined && permissionDenied(error)) return listedMode
    if (!/unsupported|not supported/i.test(error.message)) throw error
    return listedMode
  }
}

function listingType (entry) {
  // An empty longname is serialized as '-' with three empty rights fields.
  if (entry.type === '-' && entry.rights &&
      ['user', 'group', 'other'].every(key => entry.rights[key] === '')) return
  // Older servers expose type/rights sliced from the longname, but omit
  // the longname itself. A server that sent only the basename has supplied
  // no independent type information.
  if (entry.type === entry.name[0] && entry.rights) {
    const bits = ['user', 'group', 'other']
    const filenameOnly = bits.every((key, i) =>
      entry.rights[key] === entry.name.slice(1 + 3 * i, 4 + 3 * i).replace(/-/g, ''))
    if (filenameOnly) return
  }
  return entry.type
}

function listedPosixMode (entry) {
  const type = listingType(entry)
  if (!entry.rights || (type !== '-' && type !== 'd')) return
  let mode = type === 'd' ? 0o040000 : 0o100000
  for (const [key, shift] of [['user', 6], ['group', 3], ['other', 0]]) {
    const rights = entry.rights[key]
    const pattern = key === 'other' ? /^r?w?[xtT]?$/ : /^r?w?[xsS]?$/
    if (typeof rights !== 'string' || !pattern.test(rights)) return
    const bits = (rights.includes('r') ? 4 : 0) | (rights.includes('w') ? 2 : 0) | (/[xst]/.test(rights) ? 1 : 0)
    mode |= bits << shift
  }
  return mode
}

async function validatedRoot (remote, lstat, list) {
  if (/^(?:\/+|\/?[A-Za-z]:\/+|\/[A-Za-z]:)$/.test(remote)) return remote
  const root = remote.replace(/\/+$/, '')
  let mode, denied
  try {
    mode = (await remoteMode(root, lstat)) & 0o170000
  } catch (error) {
    if (!permissionDenied(error)) throw error
    denied = error
  }
  if (mode === 0o040000) return root
  if (!mode) {
    const slash = root.lastIndexOf('/')
    const parent = slash < 0 ? '.' : root.slice(0, slash) || '/'
    const name = root.slice(slash + 1)
    const entry = (await list(parent)).find(entry => entry.name === name)
    const type = (entry?.mode & 0o170000) || ((entry && listedPosixMode(entry)) & 0o170000)
    if (!type && denied) throw denied
    if (type ? type === 0o040000 : entry && listingType(entry) === 'd') return root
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

const fileId = stat => `${stat.dev}:${stat.ino}`

async function checkDestination (fs, dir, name, stat, written) {
  if (!stat) return
  const previous = written.get(fileId(stat))
  if (!previous) return
  if (!Number.isSafeInteger(stat.dev) || !Number.isSafeInteger(stat.ino) || !stat.ino) {
    // Legacy IPC serializes stat fields as JSON numbers. Two different
    // inodes may round to the same value. Distinct directory entries can
    // still be distinguished by their on-disk spellings.
    const names = await fs.readdirAsync(dir)
    const spelling = name => {
      if (names.includes(name)) return name
      const folded = name.normalize('NFC').toLowerCase()
      const matches = names.filter(item => item.normalize('NFC').toLowerCase() === folded)
      if (matches.length === 1) return matches[0]
    }
    const current = spelling(name)
    if (current && previous.map(spelling).every(other => other && other !== current)) return
  }
  throw new Error(`Duplicate destination name: ${name}`)
}

// Older servers can transfer individual files and expose mkdir/lstat/rename
// through the local filesystem RPC. Stage each file before merging it.
export async function downloadLegacyFolder (remotePath, localPath, options) {
  const { fs, download, control, uniqueId, onProgress } = options
  // Older RPCs cannot cancel requests already sent. Stop waiting locally and
  // check the transfer state before issuing each subsequent request.
  async function lookup (method, path) {
    await control.checkpoint()
    const { signal } = control.abort
    signal.throwIfAborted()
    let onAbort
    const cancelled = new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      return await Promise.race([options[method](path), cancelled])
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }
  const list = path => lookup('list', path)
  const lstat = path => lookup('lstat', path)
  const realpath = path => lookup('realpath', path)
  let transferred = 0
  async function visit (remote, local) {
    await control.checkpoint()
    const entries = await list(remote)
    const names = new Set()
    const planned = []
    let canonicalDir
    for (const entry of entries) {
      if (entry.name === '.' || entry.name === '..') continue
      if (!entry.name || /[/\0]/.test(entry.name)) throw new Error(`Invalid SFTP filename: ${entry.name}`)
      const from = remote.replace(/\/?$/, '/') + entry.name
      if (entry.name.includes('\\')) {
        canonicalDir ??= await realpath(remote)
        if (await realpath(from) !== canonicalDir.replace(/\/?$/, '/') + entry.name) {
          throw new Error(`Invalid SFTP filename: ${entry.name}`)
        }
      }
      // Older servers can report the first character of a filename-only
      // longname as its type. Prefer LSTAT when READDIR supplies no type bits.
      const attributesMode = (entry.mode & 0o170000) ? entry.mode : await remoteMode(from, lstat, listedPosixMode(entry)) ?? entry.mode
      const mode = attributesMode & 0o170000
      const type = mode ? undefined : listingType(entry)
      const directory = mode ? mode === 0o040000 : type === 'd'
      const regular = mode ? mode === 0o100000 : type === '-'
      if (!directory && !regular) {
        throw new Error(`Unsupported SFTP file type: ${entry.name}`)
      }
      const name = sanitizeFilename(entry.name)
      if (names.has(name)) throw new Error(`Duplicate destination name: ${name}`)
      names.add(name)
      planned.push({ entry: { ...entry, mode: attributesMode }, name, directory, from })
    }
    await control.checkpoint()
    const dir = await localEntry(fs, local)
    if (!dir) await fs.mkdir(local)
    else if (dir.isSymbolicLink || !dir.isDirectory) throw new Error(`Destination is not a directory: ${local}`)
    const written = new Map()
    for (const { entry, name, directory, from } of planned) {
      await control.checkpoint()
      const to = resolve(local, name)
      const target = await localEntry(fs, to)
      await checkDestination(fs, local, name, target, written)
      if (directory) {
        await visit(from, to)
      } else {
        if (target && (target.isSymbolicLink || (target.mode & 0o170000) !== 0o100000)) {
          throw new Error(`Destination is not a regular file: ${to}`)
        }
        const staging = resolve(local, '.electerm-' + uniqueId())
        await fs.mkdir(staging, { mode: 0o700 })
        const temporary = resolve(staging, 'download')
        try {
          await control.checkpoint()
          await download(from, temporary, entry, bytes => onProgress?.(transferred + bytes))
          await control.checkpoint()
          await fs.rename(temporary, to)
        } finally {
          await removeStagingDirectory(fs, staging)
        }
      }
      const stat = await fs.lstatAsync(to)
      if (!directory) {
        transferred += stat.size
        onProgress?.(transferred)
      }
      const id = fileId(stat)
      if (!written.has(id)) written.set(id, [])
      written.get(id).push(name)
    }
  }
  await control.checkpoint()
  await visit(await validatedRoot(remotePath, lstat, list), localPath)
  return transferred
}
