const fs = require('original-fs')
const { randomUUID } = require('node:crypto')
const { tmpdir } = require('node:os')
const { extname, join } = require('node:path')

// Background edits outlive the file list and must not share the modal
// editor's single watchFile / file-change subscription.
const sessions = new Map()

function tempName (name) {
  const prefix = `electerm-temp-${randomUUID()}-`
  if (Buffer.byteLength(prefix + name) <= 255) return prefix + name
  const suffix = extname(name)
  const extension = Buffer.byteLength(suffix) < 255 - prefix.length ? suffix : ''
  let stem = prefix
  for (const char of name) {
    if (Buffer.byteLength(stem + char + extension) > 255) break
    stem += char
  }
  return stem + extension
}

function revision (stat) {
  return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
}

function remoteEditorSaved (documents, id, path, version) {
  const file = sessions.get(id)?.get(path)
  if (file) file.saved = version
}

function closeRemoteEditorFile (documents, id, path) {
  const files = sessions.get(id)
  const file = files?.get(path)
  if (!file) return
  files.delete(path)
  clearTimeout(file.poll)
  clearTimeout(file.timer)
  // A save may still be in flight or too recent for the next poll.
  const stat = fs.statSync(path, { throwIfNoEntry: false })
  if (!stat) return
  if (revision(stat) !== file.saved) throw new Error(`Unsynced changes kept in ${path}`)
  fs.unlinkSync(path)
}

function filesForDocument (documents, id) {
  if (sessions.has(id)) return sessions.get(id)
  const files = new Map()
  sessions.set(id, files)
  const revoke = revoked => {
    if (revoked !== id) return
    documents.off('revoke', revoke)
    for (const path of files.keys()) {
      try {
        closeRemoteEditorFile(documents, id, path)
      } catch (err) {
        console.error(err)
      }
    }
    sessions.delete(id)
  }
  documents.on('revoke', revoke)
  return files
}

function watchEditorFile (files, path, file, owner) {
  // watchFile takes its own initial snapshot asynchronously and can miss a
  // fast first save. Start polling from the revision we saw at creation.
  let observed = file.saved
  function schedulePoll () {
    // Stat the path each time so atomic replacements are tracked too.
    file.poll = setTimeout(() => fs.stat(path, onStat), 500).unref()
  }
  function onStat (err, stat) {
    if (!files.has(path)) return
    schedulePoll()
    if (err || !stat.nlink) return
    const version = revision(stat)
    if (version === observed) return
    observed = version
    file.timer = setTimeout(() => {
      owner.send('remote-editor-change', path, version)
    }, 200)
  }
  schedulePoll()
}

async function createRemoteEditorFile (documents, id, name, text) {
  if (!documents.isAuthorized(id)) throw new Error('auth required')
  if (!name || /[\\/:]/.test(name)) throw new Error('Invalid editor filename')
  const path = join(tmpdir(), tempName(name))
  // Only clean up after exclusive creation has established ownership.
  const handle = await fs.promises.open(path, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(text)
    } finally {
      await handle.close()
    }
    const owner = documents.owner(id)
    if (!owner) throw new Error('Desktop document closed')
    const files = filesForDocument(documents, id)
    const file = { saved: revision(fs.statSync(path)) }
    files.set(path, file)
    watchEditorFile(files, path, file, owner)
    return path
  } catch (err) {
    fs.rmSync(path, { force: true })
    throw err
  }
}

module.exports = { createRemoteEditorFile, closeRemoteEditorFile, remoteEditorSaved }
