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

function planEntries (entries, remoteDir, localDir) {
  const names = new Set()
  return entries.filter(entry => entry.filename !== '.' && entry.filename !== '..').map(entry => {
    const { filename } = entry
    if (!filename || /[\\/\0]/.test(filename)) throw new Error(`Invalid SFTP entry in ${remoteDir}: ${filename}`)
    const name = sanitizeFilename(filename)
    const key = process.platform === 'win32' ? name.normalize('NFC').toLowerCase() : name
    if (names.has(key)) throw new Error(`Duplicate destination name in ${localDir}: ${name}`)
    names.add(key)
    return {
      remote: remoteDir.replace(/\/?$/, '/') + filename,
      local: path.join(localDir, name),
      attrs: entry.attrs,
      type: entry.longname?.[0]
    }
  })
}

async function downloadSftpFolder (sftp, remotePath, localPath, { onProgress, signal, waitIfPaused } = {}) {
  const list = promisify(sftp.readdir.bind(sftp))
  const lstat = promisify(sftp.lstat.bind(sftp))
  let transferred = 0
  let total = 0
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
          onProgress?.(transferred, total)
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

  async function copyDirectory (remoteDir, localDir) {
    await checkActive()
    const entries = planEntries(await list(remoteDir), remoteDir, localDir)
    for (const entry of entries) {
      await checkActive()
      entry.attrs = entry.attrs || {}
      if (!(entry.attrs.mode & 0o170000) && !entry.type) entry.attrs = await lstat(entry.remote)
      const modeType = entry.attrs.mode & 0o170000
      if (modeType) {
        entry.type = modeType === 0o040000 ? 'd' : modeType === 0o100000 ? '-' : undefined
      }
      // SFTP directory entries can link outside the tree or form cycles.
      if (entry.type !== 'd' && entry.type !== '-') throw new Error(`Unsupported SFTP file type: ${entry.remote}`)
      if (entry.type === '-') total += entry.attrs.size || 0
    }
    await checkActive()
    await ensureDirectory(localDir)
    const written = new Set()
    for (const entry of entries) {
      await checkActive()
      const target = await localStat(entry.local)
      // Detect aliases using the actual destination filesystem (case folding,
      // normalization, and short names can differ even between mounted drives).
      if (target && written.has(target.ino)) throw new Error(`Duplicate destination: ${entry.local}`)
      if (entry.type === 'd') {
        await copyDirectory(entry.remote, entry.local)
      } else {
        if (target && !target.isFile()) throw new Error(`Destination is not a regular file: ${entry.local}`)
        await copyFile(entry)
      }
      written.add((await fs.promises.lstat(entry.local, { bigint: true })).ino)
    }
  }

  await checkActive()
  const root = await lstat(remotePath)
  if (!root.isDirectory()) throw new Error(`Source is not a directory: ${remotePath}`)
  await copyDirectory(remotePath, localPath)
  return transferred
}

module.exports = { downloadSftpFolder }
