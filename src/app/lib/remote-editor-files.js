const fs = require('original-fs')
const { randomUUID } = require('node:crypto')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

// Background edits outlive the file list and must not share the modal
// editor's single watchFile / file-change subscription.
const sessions = new Map()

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
  clearTimeout(file.timer)
  fs.unwatchFile(path, file.listener)
  // A save may still be in flight or too recent for watchFile to have fired.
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

async function createRemoteEditorFile (documents, id, name, text) {
  if (!documents.isAuthorized(id)) throw new Error('auth required')
  if (!name || /[\\/:]/.test(name)) throw new Error('Invalid editor filename')
  const path = join(tmpdir(), `electerm-temp-${randomUUID()}-${name}`)
  await fs.promises.writeFile(path, text, { flag: 'wx', mode: 0o600 })
  try {
    const owner = documents.owner(id)
    if (!owner) throw new Error('Desktop document closed')
    const files = filesForDocument(documents, id)
    const file = { saved: revision(fs.statSync(path)) }
    // Watch the path so editors that replace the inode on save keep working.
    file.listener = stat => {
      clearTimeout(file.timer)
      if (!stat.nlink || !files.has(path)) return
      file.timer = setTimeout(() => {
        owner.send('remote-editor-change', path, revision(stat))
      }, 200)
    }
    fs.watchFile(path, { interval: 500, persistent: false }, file.listener)
    files.set(path, file)
    return path
  } catch (err) {
    fs.rmSync(path, { force: true })
    throw err
  }
}

module.exports = { createRemoteEditorFile, closeRemoteEditorFile, remoteEditorSaved }
