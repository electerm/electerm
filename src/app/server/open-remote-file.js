/**
 * Download a remote file to a temporary local file and open it with the
 * system default application.
 */

const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const { tmpdir } = require('node:os')
const { extname, join, sep } = require('node:path')
const sanitizeFilename = require('../common/sanitize-filename')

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

async function openRemoteFileWithDefaultApp (name, download) {
  const tempPath = createTempFilePath(name)
  try {
    await download(tempPath)
  } catch (err) {
    await fs.promises.rm(tempPath, { force: true }).catch(() => {})
    throw err
  }
  // Lazy require: lib/fs pulls in runtime-constants/log, which must not load
  // when a session module is imported by a test without the dev env flag.
  const { fsExport } = require('../lib/fs')
  return fsExport.openFile(tempPath)
}

module.exports = {
  createTempFilePath,
  openRemoteFileWithDefaultApp
}
