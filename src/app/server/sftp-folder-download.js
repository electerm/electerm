const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { promisify } = require('node:util')
const fs = require('original-fs')
const sanitizeFilename = require('../common/sanitize-filename')

async function localStat (file) {
  try {
    return await fs.promises.lstat(file, { bigint: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function ensureDirectory (dir) {
  try {
    await fs.promises.mkdir(dir)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    // lstat also identifies Windows junctions as links.
    if (!(await fs.promises.lstat(dir)).isDirectory()) {
      throw new Error(`Destination is not a directory: ${dir}`)
    }
  }
}

function listingAccess ({ filename, longname }) {
  if (longname === filename) return
  return /^([-dlbcps](?:[r-][w-][xsS-]){2}[r-][w-][xtT-])(?:[+@.]?\s|$)/.exec(longname)?.[1]
}

function entryType (entry) {
  const { attrs } = entry
  const mode = attrs?.mode & 0o170000
  if (mode === 0o040000) return 'd'
  if (mode === 0o100000) return '-'
  if (mode === 0o120000) return 'l'
  if (mode) return 'other'
  return listingAccess(entry)?.[0]
}

function planEntries (entries, remoteDir, localDir) {
  const names = new Set()
  return entries.filter(entry => entry.filename !== '.' && entry.filename !== '..').map(entry => {
    const { filename } = entry
    if (!filename || /[/\0]/.test(filename)) throw new Error(`Invalid SFTP entry in ${remoteDir}: ${filename}`)
    const name = sanitizeFilename(filename)
    if (names.has(name)) throw new Error(`Duplicate destination name in ${localDir}: ${name}`)
    names.add(name)
    return {
      filename,
      longname: entry.longname,
      remote: remoteDir.replace(/\/?$/, '/') + filename,
      local: path.join(localDir, name),
      attrs: entry.attrs,
      type: entryType(entry)
    }
  })
}

// Match the single-file downloader's 2 MiB window, on one SFTP handle.
const readChunkSize = 32 * 1024
const readsPerWindow = 64

async function waitForSftp (operation, signal) {
  if (!signal) return operation
  let onAbort
  const cancelled = new Promise((resolve, reject) => {
    onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([operation, cancelled])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function acquireHandle (opening, close, signal) {
  try {
    return await waitForSftp(opening, signal)
  } catch (error) {
    if (signal?.aborted) opening.then(close).catch(() => {})
    throw error
  }
}

// Downloads share the file panel's SFTP subsystem. Install one set of
// listeners regardless of how many downloads are using the same channel.
const channelWatches = new WeakMap()
function watchChannel (sftp, transfer) {
  let watch = channelWatches.get(sftp)
  if (!watch) {
    const users = new Set()
    const events = ['end', 'close', 'error']
    const onDisconnect = error => {
      if (watch.error) return
      watch.error = error instanceof Error ? error : new Error('SFTP connection closed')
      for (const user of users) user.abort(watch.error)
    }
    watch = {
      users,
      error: null,
      check () {
        if (!sftp.readable || sftp.outgoing.state !== 'open') onDisconnect()
      },
      release (transfer) {
        users.delete(transfer)
        if (users.size) return
        for (const event of events) sftp.removeListener(event, onDisconnect)
        channelWatches.delete(sftp)
      }
    }
    for (const event of events) sftp.on(event, onDisconnect)
    channelWatches.set(sftp, watch)
  }
  watch.users.add(transfer)
  if (watch.error) transfer.abort(watch.error)
  return watch
}

async function downloadSftpFolder (sftp, remotePath, localPath, options = {}) {
  const transfer = new AbortController()
  const { signal } = transfer
  const owner = options.signal
  const onCancel = () => transfer.abort(owner.reason)
  if (owner?.aborted) onCancel()
  else owner?.addEventListener('abort', onCancel, { once: true })
  const watch = watchChannel(sftp, transfer)
  const close = handle => {
    watch.check()
    // After EOF ssh2 has already drained pending requests. Sending another
    // CLOSE would register a callback that can never receive a response.
    if (!watch.error) return promisify(sftp.close.bind(sftp))(handle)
  }
  try {
    return await copyFolder(sftp, remotePath, localPath, options, watch, close, transfer)
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    owner?.removeEventListener('abort', onCancel)
    watch.release(transfer)
  }
}

async function copyFolder (sftp, remotePath, localPath, { onProgress, onWarning, waitIfPaused }, watch, close, transfer) {
  const { signal } = transfer
  const maxBatchBytes = readChunkSize * readsPerWindow
  let smallFileLimit = Math.min(8, sftp.maxOpenHandles || 8)
  const opendir = promisify(sftp.opendir.bind(sftp))
  const readdir = promisify(sftp.readdir.bind(sftp))
  let transferred = 0
  let total = 0
  let sizeKnown = true
  let supportsLstat = true
  let pause
  async function checkActive () {
    watch.check()
    signal.throwIfAborted()
    if (waitIfPaused) {
      pause ??= waitForSftp(waitIfPaused(), signal).finally(() => { pause = null })
      await pause
      watch.check()
      signal.throwIfAborted()
    }
  }

  async function metadata (method, remote) {
    await checkActive()
    return waitForSftp(promisify(sftp[method].bind(sftp))(remote), signal)
  }

  async function list (remote) {
    await checkActive()
    const handle = await acquireHandle(opendir(remote), close, signal)
    const entries = []
    try {
      for (;;) {
        await checkActive()
        try {
          const page = await waitForSftp(readdir(handle), signal)
          for (const entry of page) entries.push(entry)
        } catch (error) {
          // Handle-based ssh2 READDIR filters dot entries, so an empty page
          // may precede more entries. Only SSH_FX_EOF ends the listing.
          if (error.code === 1) return entries
          throw error
        }
      }
    } finally {
      await waitForSftp(close(handle), signal)
    }
  }

  async function openFile (entry) {
    await checkActive()
    const open = promisify(sftp.open.bind(sftp))
    return acquireHandle(open(entry.remote, 'r'), close, signal)
  }

  async function * readFileChunks (entry, openedHandle) {
    const read = promisify(sftp.read.bind(sftp))
    const handle = openedHandle ?? await openFile(entry)
    const size = entry.attrs.size
    const hasSize = Number.isSafeInteger(size) && size >= 0
    async function readChunk (position, length) {
      const buffer = Buffer.allocUnsafe(length)
      let filled = 0
      while (filled < length) {
        await checkActive()
        const count = await read(handle, buffer, filled, length - filled, position + filled)
        if (!count) break
        filled += count
      }
      if (hasSize && filled !== Math.min(length, size - position)) {
        throw new Error(`Source changed size during download: ${entry.remote}`)
      }
      return buffer.subarray(0, filled)
    }
    try {
      if (!hasSize) {
        // Without a trustworthy size, advance one chunk at a time until EOF.
        for (let offset = 0; ; offset += readChunkSize) {
          const chunk = await waitForSftp(readChunk(offset, readChunkSize), signal)
          if (chunk.length) yield chunk
          if (chunk.length < readChunkSize) return
        }
      }
      // The extra byte checks for growth since READDIR without truncating a
      // changing file and replacing a valid local copy with that partial data.
      // Keep linked entries independent of sibling requests so a failed read
      // can skip the entry without cancelling the transfer.
      const windowSize = entry.throughLink ? 1 : readsPerWindow
      for (let offset = 0; offset <= size;) {
        await checkActive()
        const window = []
        while (window.length < windowSize && offset <= size) {
          const length = Math.min(readChunkSize, size + 1 - offset)
          window.push(readChunk(offset, length))
          offset += length
        }
        const chunks = await waitForSftp(Promise.all(window), signal)
        for (const chunk of chunks) {
          await checkActive()
          if (chunk.length) yield chunk
        }
      }
    } catch (error) {
      // Stop sibling and short reads even if another request never replies.
      if (!entry.throughLink) transfer.abort(error)
      throw error
    } finally {
      await waitForSftp(close(handle), signal)
    }
  }

  async function readAhead (entry) {
    let handle
    try {
      handle = await openFile(entry)
    } catch (error) {
      // SSH_FX_FAILURE is the generic v3 response for exhausted handles.
      // Retry just this OPEN after the other files in the batch have closed.
      if (![4, 'EMFILE', 'ENFILE'].includes(error.code) || signal.aborted) throw error
      smallFileLimit = 1
      return
    }
    const chunks = []
    for await (const chunk of readFileChunks(entry, handle)) {
      chunks.push(chunk)
    }
    return chunks
  }

  async function copyFile (entry, chunks) {
    const startOffset = transferred
    const temporary = path.join(path.dirname(entry.local), '.electerm-' + randomUUID())
    const mode = entry.attrs.mode === undefined ? undefined : entry.attrs.mode & 0o777
    const handle = await fs.promises.open(temporary, 'wx', mode ?? 0o666)
    try {
      const source = chunks ?? readFileChunks(entry)
      await pipeline(source, async function * (source) {
        for await (const chunk of source) {
          await checkActive()
          yield chunk
          transferred += chunk.length
          onProgress?.(transferred, sizeKnown ? total : null)
        }
      }, handle.createWriteStream(), { signal })
      await checkActive()
      if (Number.isSafeInteger(entry.attrs.size) && transferred - startOffset !== entry.attrs.size) {
        throw new Error(`Source changed size during download: ${entry.remote}`)
      }
      // Creation applies the local umask. Restore the advertised permissions
      // only once the staged file is complete, as for a single-file download.
      if (mode !== undefined) {
        try {
          await fs.promises.chmod(temporary, mode)
        } catch (error) {
          // Some writable volumes do not implement Unix permission changes.
          if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM'].includes(error.code)) throw error
        }
        await checkActive()
      }
      // Replace the directory entry only after the entire download succeeds.
      // This also avoids modifying other hard links to an overwritten file.
      await fs.promises.rename(temporary, entry.local)
    } catch (error) {
      if (entry.throughLink) transferred = startOffset
      throw error
    } finally {
      await handle.close()
      await fs.promises.rm(temporary, { force: true })
    }
  }

  async function followLink (remote, directory) {
    const target = await metadata('realpath', remote)
    const attrs = await metadata('stat', target)
    const type = entryType({ attrs })
    if (type === 'd') {
      for (let ancestor = directory; ancestor; ancestor = ancestor.parent) {
        ancestor.canonical ??= await metadata('realpath', ancestor.remote)
        if (target === ancestor.canonical) throw new Error('Directory symlink cycle')
      }
    }
    return { remote: target, attrs, type }
  }

  function skipLinkedEntry (entry, error) {
    signal.throwIfAborted()
    if (!entry.throughLink) throw error
    sizeKnown = false
    onWarning?.((entry.link ?? entry.remote) + ': ' + error.message)
  }

  async function scanEntry (entry, directory) {
    if (entry.filename.includes('\\')) {
      // Ask the SFTP server whether the backslash denotes a literal character
      // in this entry or introduces another path component.
      directory.canonical ??= await metadata('realpath', directory.remote)
      if (await metadata('realpath', entry.remote) !== directory.canonical.replace(/\/?$/, '/') + entry.filename) {
        throw new Error('Invalid SFTP entry in ' + directory.remote + ': ' + entry.filename)
      }
    }
    entry.attrs ??= {}
    if (supportsLstat && (!entry.type || (entry.type === '-' && entry.attrs.mode === undefined))) {
      try {
        const attrs = await metadata('lstat', entry.remote)
        if (attrs.mode !== undefined) entry.attrs.mode = attrs.mode
        entry.attrs.size ??= attrs.size
        entry.type = entryType(entry)
      } catch (error) {
        // Type is mandatory. A listing that already identifies a regular
        // file can still be copied when its optional LSTAT is denied.
        if (!entry.type || (error.code !== 3 && error.code !== 8)) throw error
        if (error.code === 8) supportsLstat = false
      }
    }
    if (entry.type === 'l') {
      entry.throughLink = true
      entry.link = entry.remote
      Object.assign(entry, await followLink(entry.link, directory))
    }
    if (entry.type === 'd') {
      entry.children = await scanDirectory(entry.remote, entry.local, directory, entry.throughLink)
    } else if (entry.type === '-') {
      if (entry.attrs.mode === undefined) {
        const access = listingAccess(entry)
        if (!access) throw new Error('Missing SFTP file permissions for ' + entry.remote)
        // The validated access field has nine rwx bits. Lowercase s/t
        // include execute permission; uppercase S/T do not.
        let mode = 0
        for (const char of access.slice(1)) {
          mode = (mode << 1) | Number('rwxst'.includes(char))
        }
        entry.attrs.mode = mode
      }
      if (Number.isSafeInteger(entry.attrs.size) && entry.attrs.size >= 0) total += entry.attrs.size
      else sizeKnown = false
    } else {
      throw new Error('Unsupported SFTP file type: ' + entry.remote)
    }
  }

  async function scanDirectory (remoteDir, localDir, parent, throughLink = false) {
    await checkActive()
    const directory = { remote: remoteDir, parent }
    const entries = []
    for (const entry of planEntries(await list(remoteDir), remoteDir, localDir)) {
      await checkActive()
      entry.throughLink = throughLink || entry.type === 'l'
      try {
        await scanEntry(entry, directory)
        entries.push(entry)
      } catch (error) {
        skipLinkedEntry(entry, error)
      }
    }
    return entries
  }

  async function copyDirectory (entries, localDir) {
    await checkActive()
    await ensureDirectory(localDir)
    const written = new Set()
    async function writeEntry (entry, chunks) {
      await checkActive()
      try {
        const target = await localStat(entry.local)
        // Detect aliases using the actual destination filesystem (case folding,
        // normalization, and short names can differ even between mounted drives).
        if (target && written.has(`${target.dev}:${target.ino}`)) throw new Error(`Duplicate destination: ${entry.local}`)
        if (entry.type === 'd') {
          await copyDirectory(entry.children, entry.local)
        } else {
          if (target && !target.isFile()) throw new Error(`Destination is not a regular file: ${entry.local}`)
          await copyFile(entry, chunks)
        }
        const result = await fs.promises.lstat(entry.local, { bigint: true })
        written.add(`${result.dev}:${result.ino}`)
      } catch (error) {
        skipLinkedEntry(entry, error)
      }
    }

    // Buffer only one run of small siblings. Publishing in listing order keeps
    // alias checks against the actual destination filesystem deterministic.
    for (let i = 0; i < entries.length;) {
      await checkActive()
      const batch = []
      let bytes = 0
      while (i < entries.length && batch.length < smallFileLimit) {
        const entry = entries[i]
        const size = entry.attrs.size
        if (entry.throughLink || entry.type !== '-' || !Number.isSafeInteger(size) || size < 0 ||
            size >= 1024 * 1024 || bytes + size > maxBatchBytes) break
        batch.push(entry)
        bytes += size
        i++
      }
      if (batch.length < 2) {
        await writeEntry(batch[0] ?? entries[i++])
        continue
      }
      const files = await Promise.all(batch.map(async entry => {
        try {
          return await readAhead(entry)
        } catch (error) {
          // Wake other reads, including a stalled OPEN, before unwinding.
          transfer.abort(error)
        }
      }))
      signal.throwIfAborted()
      for (let j = 0; j < batch.length; j++) await writeEntry(batch[j], files[j])
    }
  }

  await checkActive()
  // A trailing slash can cause LSTAT to follow a final symbolic link.
  const driveRoot = /^(?:[A-Za-z]:\/+|\/[A-Za-z]:\/*)$/.test(remotePath)
  const rootPath = /^[A-Za-z]:\/+$/i.test(remotePath) ? remotePath.slice(0, 2) + '/' : remotePath.replace(/\/+$/, '') || '/'
  let rootType, denied
  try {
    rootType = entryType({ attrs: await metadata('lstat', rootPath) })
  } catch (error) {
    // A gateway can allow READDIR even when LSTAT is restricted.
    if (error.code === 8) supportsLstat = false
    else if (error.code === 3) denied = error
    else throw error
  }
  if (!rootType && (rootPath === '/' || driveRoot)) {
    // Filesystem roots have no parent entry. READDIR below validates the root.
    rootType = 'd'
  } else if (!rootType) {
    const siblings = await list(path.posix.dirname(rootPath))
    const source = siblings.find(entry => entry.filename === path.posix.basename(rootPath))
    if (source) rootType = entryType(source)
  }
  if (!rootType && denied) throw denied
  const root = rootType === 'l'
    ? await followLink(rootPath)
    : { remote: rootPath, type: rootType }
  if (root.type !== 'd') throw new Error(`Source is not a directory: ${remotePath}`)
  const entries = await scanDirectory(root.remote, localPath)
  await copyDirectory(entries, localPath)
  if (!sizeKnown) onProgress?.(transferred, transferred)
  return transferred
}

class SftpFolderDownload {
  constructor (sftp, options) {
    this.sftp = sftp
    this.options = options
    this.controller = new AbortController()
    this.state = { transferred: 0, total: 0, paused: false, completed: false }
  }

  startTransfer () {
    if (this.controller.signal.aborted) return Promise.resolve()
    this.running ??= this.download()
    return this.running
  }

  async download () {
    const { remotePath, localPath, onProgress, onWarning } = this.options
    try {
      const size = await downloadSftpFolder(this.sftp, remotePath, localPath, {
        signal: this.controller.signal,
        onWarning,
        waitIfPaused: async () => {
          while (this.paused) await this.paused
        },
        onProgress: (transferred, total) => {
          Object.assign(this.state, { transferred, total })
          onProgress?.(transferred, total)
        }
      })
      Object.assign(this.state, { transferred: size, total: size, completed: true })
    } catch (error) {
      this.state.error = error
      throw error
    }
  }

  pause () {
    this.state.paused = true
    this.paused ??= new Promise(resolve => { this.unpause = resolve })
  }

  resume () {
    this.state.paused = false
    this.unpause?.()
    this.unpause = null
    this.paused = null
  }

  destroy () {
    this.controller.abort()
    this.resume()
  }

  getState () {
    return { ...this.state }
  }
}

module.exports = { SftpFolderDownload, downloadSftpFolder }
