const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { promisify } = require('node:util')
const fs = process.versions.electron ? require('original-fs') : require('node:fs')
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

function entryType ({ attrs, filename, longname }) {
  const mode = attrs?.mode & 0o170000
  if (mode === 0o040000) return 'd'
  if (mode === 0o100000) return '-'
  if (mode) return 'other'
  if (longname !== filename) return /^([-dlbcps])[rwxstST-]{9}(?:[+@.]?\s|$)/.exec(longname)?.[1]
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
      remote: remoteDir.replace(/\/?$/, '/') + filename,
      local: path.join(localDir, name),
      attrs: entry.attrs,
      type: entryType(entry)
    }
  })
}

async function downloadSftpFolder (sftp, remotePath, localPath, { onProgress, signal, waitIfPaused } = {}) {
  const list = promisify(sftp.readdir.bind(sftp))
  const lstat = promisify(sftp.lstat.bind(sftp))
  let transferred = 0
  let total = 0
  let sizeKnown = true
  async function checkActive () {
    signal?.throwIfAborted()
    await waitIfPaused?.()
    signal?.throwIfAborted()
  }

  async function copyFile (entry) {
    const temporary = path.join(path.dirname(entry.local), '.electerm-' + randomUUID())
    const mode = entry.attrs.mode === undefined ? 0o666 : entry.attrs.mode & 0o777
    const handle = await fs.promises.open(temporary, 'wx', mode)
    try {
      await pipeline(sftp.createReadStream(entry.remote), async function * (source) {
        for await (const chunk of source) {
          await checkActive()
          yield chunk
          transferred += chunk.length
          if (sizeKnown) onProgress?.(transferred, total)
        }
      }, handle.createWriteStream(), { signal })
      await checkActive()
      // Replace the directory entry only after the entire download succeeds.
      // This also avoids modifying other hard links to an overwritten file.
      await fs.promises.rename(temporary, entry.local)
    } finally {
      await handle.close()
      await fs.promises.rm(temporary, { force: true })
    }
  }

  async function scanDirectory (remoteDir, localDir) {
    await checkActive()
    const entries = planEntries(await list(remoteDir), remoteDir, localDir)
    let canonicalDir
    for (const entry of entries) {
      await checkActive()
      if (entry.filename.includes('\\')) {
        // Ask the SFTP server whether the backslash denotes a literal character
        // in this entry or introduces another path component.
        const realpath = promisify(sftp.realpath.bind(sftp))
        canonicalDir ??= await realpath(remoteDir)
        if (await realpath(entry.remote) !== canonicalDir.replace(/\/?$/, '/') + entry.filename) {
          throw new Error(`Invalid SFTP entry in ${remoteDir}: ${entry.filename}`)
        }
      }
      if (!entry.type) {
        entry.attrs = { ...entry.attrs, ...await lstat(entry.remote) }
        entry.type = entryType(entry)
      }
      entry.attrs ??= {}
      // SFTP directory entries can link outside the tree or form cycles.
      if (entry.type === 'd') {
        entry.children = await scanDirectory(entry.remote, entry.local)
      } else if (entry.type === '-') {
        if (Number.isFinite(entry.attrs.size)) total += entry.attrs.size
        else sizeKnown = false
      } else {
        throw new Error(`Unsupported SFTP file type: ${entry.remote}`)
      }
    }
    return entries
  }

  async function copyDirectory (entries, localDir) {
    await checkActive()
    await ensureDirectory(localDir)
    const written = new Set()
    for (const entry of entries) {
      await checkActive()
      const target = await localStat(entry.local)
      // Detect aliases using the actual destination filesystem (case folding,
      // normalization, and short names can differ even between mounted drives).
      if (target && written.has(`${target.dev}:${target.ino}`)) throw new Error(`Duplicate destination: ${entry.local}`)
      if (entry.type === 'd') {
        await copyDirectory(entry.children, entry.local)
      } else {
        if (target && !target.isFile()) throw new Error(`Destination is not a regular file: ${entry.local}`)
        await copyFile(entry)
      }
      const result = await fs.promises.lstat(entry.local, { bigint: true })
      written.add(`${result.dev}:${result.ino}`)
    }
  }

  await checkActive()
  // A trailing slash can cause LSTAT to follow a final symbolic link.
  const driveRoot = /^[A-Za-z]:\/+$/i.test(remotePath)
  const rootPath = driveRoot ? remotePath.slice(0, 2) + '/' : remotePath.replace(/\/+$/, '') || '/'
  let rootType = entryType({ attrs: await lstat(rootPath) })
  if (!rootType && (rootPath === '/' || driveRoot)) {
    // Filesystem roots have no parent entry. READDIR below validates the root.
    rootType = 'd'
  } else if (!rootType) {
    const siblings = await list(path.posix.dirname(rootPath))
    const source = siblings.find(entry => entry.filename === path.posix.basename(rootPath))
    if (source) rootType = entryType(source)
  }
  if (rootType !== 'd') throw new Error(`Source is not a directory: ${remotePath}`)
  const entries = await scanDirectory(rootPath, localPath)
  await copyDirectory(entries, localPath)
  if (!sizeKnown) onProgress?.(transferred, transferred)
  return transferred
}

module.exports = { downloadSftpFolder }
