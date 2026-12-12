// Attachment filenames are generated here. Original filenames are display metadata.
const fs = require('fs').promises
const path = require('path')
const { randomUUID, randomBytes, createCipheriv, createDecipheriv } = require('crypto')
const { getDataDir } = require('../widgets/paths')

const MAX_BYTES = 5 * 1024 * 1024
const MAX_REQUEST_IMAGE_BYTES = 20 * 1024 * 1024
const IMAGE_PREFIX = /^data:(image\/(?:png|jpeg|gif|webp));base64,/
const IV_SIZE = 12
const TAG_SIZE = 16
const FILE_ID = /^[a-f0-9-]{36}\.image$/

function sessionDir (sessionId) {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,128}$/.test(sessionId)) throw new Error('Invalid chat session ID')
  return path.join(getDataDir(), 'ai-chat', sessionId)
}

function imagePath (sessionId, file) {
  if (typeof file !== 'string' || !FILE_ID.test(file)) throw new Error('Invalid chat image reference')
  return path.join(sessionDir(sessionId), file)
}

async function removeFiles (sessionId, files) {
  for (const file of files) {
    await fs.rm(imagePath(sessionId, file), { force: true })
  }
  try {
    await fs.rmdir(sessionDir(sessionId))
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  }
}

// Another window may remove an empty session directory at any point until
// the first exclusive open succeeds. Once the file exists rmdir cannot win.
async function openImageFile (dir, filename) {
  for (let attempt = 0; ; attempt++) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      return await fs.open(filename, 'wx', 0o600)
    } catch (error) {
      if (error.code !== 'ENOENT' || attempt >= 3) throw error
    }
  }
}

// Commit files before publishing their references. A failed DB write leaves
// the original row intact during migration and rolls back the new files.
async function saveChatImageTurn (row, persist) {
  const { chatSessionId } = row
  const dir = sessionDir(chatSessionId)
  const files = []
  const attachments = []
  let total = 0
  try {
    for (const attachment of row.attachments) {
      if (!attachment.dataUrl) {
        attachments.push(attachment)
        continue
      }
      const { dataUrl, ...metadata } = attachment
      const prefix = IMAGE_PREFIX.exec(dataUrl)
      if (!prefix) throw new Error('Invalid chat image')
      total += Buffer.byteLength(dataUrl.slice(prefix[0].length), 'base64')
      if (total > MAX_BYTES) throw new Error('Image attachments exceed 5 MiB')
      const imageFile = randomUUID() + '.image'
      // The per-image key lives in the protected history row. The file
      // contains binary ciphertext, with 28 bytes of nonce and tag overhead.
      const key = randomBytes(32)
      const iv = randomBytes(IV_SIZE)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const bytes = cipher.update(dataUrl.slice(prefix[0].length), 'base64')
      const end = cipher.final()
      const file = await openImageFile(dir, imagePath(chatSessionId, imageFile))
      files.push(imageFile)
      try {
        await file.writeFile(Buffer.concat([iv, cipher.getAuthTag(), bytes, end]))
      } finally {
        await file.close()
      }
      attachments.push({ ...metadata, imageFile, imageType: prefix[1], imageKey: key.toString('base64') })
    }
    const saved = { ...row, attachments }
    await persist(saved)
    return saved
  } catch (error) {
    await removeFiles(chatSessionId, files)
    throw error
  }
}

async function removeChatImageFiles (row) {
  const files = (row?.attachments || []).map(a => a.imageFile).filter(Boolean)
  if (files.length) await removeFiles(row.chatSessionId, files)
}

// Only resolve the images that survived context selection or compression,
// immediately before building the provider request.
async function resolveChatImages (messages) {
  if (!messages) return messages
  let total = 0
  const resolved = []
  const files = []
  for (const message of messages) {
    if (message?.role !== 'user' || !Array.isArray(message.content)) {
      resolved.push(message)
      continue
    }
    const content = [...message.content]
    resolved.push({ ...message, content })
    for (const [index, part] of content.entries()) {
      if (part?.type !== 'image_url') continue
      if (part.imageRef) {
        const { sessionId, file } = part.imageRef
        const filename = imagePath(sessionId, file)
        const { size } = await fs.stat(filename)
        total += Math.max(0, size - IV_SIZE - TAG_SIZE)
        files.push({ content, index, filename, ref: part.imageRef })
      } else if (part.image_url?.url?.startsWith('data:')) {
        const url = part.image_url.url
        total += Buffer.byteLength(url.slice(url.indexOf(',') + 1), 'base64')
      }
      if (total > MAX_REQUEST_IMAGE_BYTES) {
        throw new Error('Images in this request exceed 20 MiB. Retry without earlier images to keep the current message and its attachments.')
      }
    }
  }

  // Stored files are immutable. Preflight their actual sizes (including
  // repeated references) before reading any payload, then decode one at a time.
  for (const { content, index, filename, ref } of files) {
    const bytes = await fs.readFile(filename)
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(ref.key, 'base64'), bytes.subarray(0, IV_SIZE))
    decipher.setAuthTag(bytes.subarray(IV_SIZE, IV_SIZE + TAG_SIZE))
    const image = Buffer.concat([decipher.update(bytes.subarray(IV_SIZE + TAG_SIZE)), decipher.final()])
    content[index] = { type: 'image_url', image_url: { url: `data:${ref.mime};base64,${image.toString('base64')}` } }
  }
  return resolved
}

// The normal history watcher still owns transcript writes. Persist the first
// image turn here so deletion, even before the watcher fires, can recover its
// attachment references from the DB.
function withChatFiles (databaseAction) {
  const table = 'aiChatHistory'
  const migrations = new Map()
  const saveAIChatImageTurn = row => saveChatImageTurn(row, saved => databaseAction(table, 'insert', saved))

  async function migrate (row) {
    if (!migrations.has(row._id)) {
      const query = { _id: row._id }
      const task = databaseAction(table, 'findOne', query).then(current => {
        if (!current?.attachments?.some(a => a.dataUrl)) return current
        return saveChatImageTurn(current, async saved => {
          const changed = await databaseAction(table, 'update', query, saved)
          if (!changed) throw new Error('Chat turn was removed during image migration')
        })
      }).catch(error => {
        // The original row still contains the image if the disk is full. It
        // can be read normally and the next startup can retry the migration.
        console.warn('Could not migrate chat image:', error.message)
        return row
      }).finally(() => migrations.delete(row._id))
      migrations.set(row._id, task)
    }
    return migrations.get(row._id)
  }

  async function dbAction (name, op, ...args) {
    if (name === table && op === 'find') {
      const rows = await databaseAction(name, op, ...args)
      for (const [i, row] of rows.entries()) {
        if (row.attachments?.some(a => a.dataUrl)) rows[i] = await migrate(row)
      }
      return rows.filter(Boolean)
    }
    if (name === table && op === 'remove' && args[0]?._id) {
      await migrations.get(args[0]._id)
      const row = await databaseAction(name, 'findOne', args[0])
      const result = await databaseAction(name, op, ...args)
      await removeChatImageFiles(row)
      return result
    }
    return databaseAction(name, op, ...args)
  }

  return { dbAction, saveAIChatImageTurn }
}

module.exports = { saveChatImageTurn, removeChatImageFiles, resolveChatImages, withChatFiles }
