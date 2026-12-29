/**
 * Download a remote file to a temporary local file and open it with the
 * system default application.
 */

const fs = require('node:fs')
const { finished } = require('node:stream/promises')
const { randomUUID } = require('node:crypto')
const { tmpdir } = require('node:os')
const { extname, join, sep } = require('node:path')
const sanitizeFilename = require('../common/sanitize-filename')

// A file pane can have left the session registry before the worker stops.
// Only wait for the bounded launcher handoff, never for a network download.
const launches = new Set()

function waitForFileLaunches () {
  return Promise.allSettled(launches)
}

function tempFileName (name) {
  const prefix = `electerm-open-${randomUUID()}-`
  const safe = sanitizeFilename(name || 'unnamed')
  if (Buffer.byteLength(prefix + safe) <= 255) {
    return prefix + safe
  }
  const suffix = extname(safe)
  const extension = Buffer.byteLength(suffix) < 255 - prefix.length ? suffix : ''
  let stem = prefix
  for (const char of safe) {
    if (Buffer.byteLength(stem + char + extension) > 255) break
    stem += char
  }
  return stem + extension
}

function createTempFilePath (name) {
  const dir = tmpdir()
  const filePath = join(dir, tempFileName(name))
  // Defense-in-depth: the sanitized name can never leave the temp folder.
  if (!filePath.startsWith(dir + sep)) {
    throw new Error('Invalid temp file path')
  }
  return filePath
}

function revision (path) {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false })
  return stat && [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
}

// A launcher can return before the viewer reads the file. Keep the copy
// until the file session closes, preserving any edits made in the viewer.
class RemoteFileCopies {
  files = new Map()
  closed = false

  async open (name, download) {
    if (this.closed) throw new Error('File session closed')
    const path = createTempFilePath(name)
    // Establish ownership before tracking or attempting to clean up this path.
    const fd = fs.openSync(path, 'wx', 0o600)
    const output = fs.createWriteStream(path, { fd })
    const file = { output }
    this.files.set(path, file)
    try {
      await Promise.all([download(output), finished(output)])
      if (this.closed) throw new Error('File session closed')
      // Move the copy's mtime out of the current filesystem timestamp tick
      // before handing it off. Even a same-size save during launch then
      // changes the revision, without rereading large captures at shutdown.
      const now = Date.now() / 1000
      fs.utimesSync(path, now, now - 60)
      file.saved = revision(path)
      delete file.output
    } catch (err) {
      output.destroy()
      await finished(output).catch(() => {})
      this.remove(path)
      throw err
    }
    file.launching = true
    let launch
    try {
      const { fsExport } = require('../lib/fs')
      launch = fsExport.openFile(path)
      launches.add(launch)
      await launch
    } catch (err) {
      this.remove(path)
      throw err
    } finally {
      launches.delete(launch)
      file.launching = false
      if (this.closed) this.remove(path)
    }
  }

  remove (path) {
    const file = this.files.get(path)
    if (!file) return
    try {
      if (file.output || file.saved === revision(path)) fs.unlinkSync(path)
      this.files.delete(path)
    } catch (err) {
      if (err.code !== 'ENOENT') return // A viewer may still hold a Windows file lock.
      this.files.delete(path)
    }
  }

  close () {
    // Worker shutdown can exit immediately after session teardown.
    this.closed = true
    for (const [path, file] of this.files) {
      // The launcher may still need to read the path. open() takes care
      // of cleanup once the handoff completes or fails.
      if (file.launching) continue
      file.output?.destroy()
      this.remove(path)
    }
  }
}

module.exports = { RemoteFileCopies, waitForFileLaunches }
