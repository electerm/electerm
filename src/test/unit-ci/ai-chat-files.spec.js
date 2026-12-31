const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { EventEmitter } = require('node:events')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const { stageChatImage, discardChatImage, saveChatImageTurn, removeChatImageFiles, resolveChatImages, withChatFiles } = require('../../app/lib/ai-chat-files')

async function tempDataFolder (t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-chat-files-'))
  const prev = process.env.DATA_PATH
  process.env.DATA_PATH = root
  t.after(async () => {
    if (prev === undefined) delete process.env.DATA_PATH
    else process.env.DATA_PATH = prev
    await fs.rm(root, { recursive: true, force: true })
  })
  return root
}

test('pasted images belong to the document and survive a failed save until retry or reload', async t => {
  await tempDataFolder(t)
  const documents = createDesktopDocuments({ connected: true, send () {} })
  t.after(() => documents.close())
  const owner = new EventEmitter()
  const id = documents.current(owner)
  const other = documents.current(new EventEmitter())
  const bytes = Uint8Array.of(1, 2, 3).buffer
  const paste = () => stageChatImage(documents, id, 'image/webp', bytes)
  await assert.rejects(paste(), /auth required/)
  documents.authorize(id)
  documents.authorize(other)
  const tempImage = await paste()
  const file = path.join(os.tmpdir(), tempImage)
  const row = { chatSessionId: 'paste', attachments: [{ name: 'pasted.webp', tempImage }] }
  discardChatImage(other, tempImage)
  await assert.rejects(saveChatImageTurn(row, () => {}, other), /Invalid chat image/)
  await assert.rejects(saveChatImageTurn(row, () => { throw new Error('DB failed') }, id), /DB failed/)
  assert.deepEqual(await fs.readFile(file), Buffer.from(bytes))
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o077, 0)
  const saved = await saveChatImageTurn(row, () => {}, id)
  assert.equal(saved.attachments[0].imageType, 'image/webp')
  assert.ok(!('tempImage' in saved.attachments[0]))
  owner.emit('did-navigate')
  await assert.rejects(fs.stat(file), { code: 'ENOENT' })
})

test('pasted and picked images share the 5 MiB limit', async t => {
  await tempDataFolder(t)
  const documents = createDesktopDocuments({ connected: true, send () {} })
  t.after(() => documents.close())
  const id = documents.current(new EventEmitter())
  documents.authorize(id)
  const limit = 5 * 1024 * 1024
  await assert.rejects(stageChatImage(documents, id, 'image/svg+xml', new ArrayBuffer(1)), /Invalid chat image/)
  await assert.rejects(stageChatImage(documents, id, 'image/png', new ArrayBuffer(limit + 1)), /exceed 5 MiB/)
  const tempImage = await stageChatImage(documents, id, 'image/png', new ArrayBuffer(limit))
  const attachments = [{ dataUrl: 'data:image/png;base64,AQ==' }, { tempImage }]
  await assert.rejects(saveChatImageTurn({ chatSessionId: 'mixed', attachments }, () => {}, id), /exceed 5 MiB/)
  discardChatImage(id, tempImage)
  await assert.rejects(fs.stat(path.join(os.tmpdir(), tempImage)), { code: 'ENOENT' })
})

test('a pasted image cannot silently change before send, even at the same size', async t => {
  await tempDataFolder(t)
  const documents = createDesktopDocuments({ connected: true, send () {} })
  t.after(() => documents.close())
  const id = documents.current(new EventEmitter())
  documents.authorize(id)
  const tempImage = await stageChatImage(documents, id, 'image/png', Uint8Array.of(1, 2, 3).buffer)
  await fs.writeFile(path.join(os.tmpdir(), tempImage), Uint8Array.of(4, 5, 6))
  const row = { chatSessionId: 'changed', attachments: [{ tempImage }] }
  await assert.rejects(saveChatImageTurn(row, () => {}, id), /Pasted image has changed/)
})

test('chat image files survive a history round trip and belong to one turn', async t => {
  const root = await tempDataFolder(t)
  const url = 'data:image/png;base64,' + Buffer.alloc(1024 * 1024, 9).toString('base64')
  const row = { _id: 'one', chatSessionId: 'session', attachments: [{ name: 'a.png', dataUrl: url }] }
  let persisted
  const save = data => saveChatImageTurn(data, saved => { persisted = JSON.stringify(saved) })
  const first = await save(row)
  assert.ok(persisted.length < 300)
  const second = await save({ ...row, _id: 'two' })
  const file = path.join(root, 'ai-chat', 'session', first.attachments[0].imageFile)
  assert.equal((await fs.stat(file)).size, 1024 * 1024 + 28)
  const read = (saved, sessionId = saved.chatSessionId) => resolveChatImages([{
    role: 'user', content: [{ type: 'image_url', imageRef: { sessionId, file: saved.attachments[0].imageFile, key: saved.attachments[0].imageKey, mime: saved.attachments[0].imageType } }]
  }])
  await removeChatImageFiles(first)
  await assert.rejects(read(first), { code: 'ENOENT' })
  assert.equal((await read(second))[0].content[0].image_url.url, url)
  await assert.rejects(read(second, '../escape'), /Invalid chat session/)
  await assert.rejects(saveChatImageTurn(row, () => { throw new Error('DB failed') }), /DB failed/)
  const dir = path.join(root, 'ai-chat', 'session')
  assert.deepEqual(await fs.readdir(dir), [second.attachments[0].imageFile])
  await removeChatImageFiles(second)
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' })
})

test('opening legacy history migrates inline images once and deletes files with their turn', async t => {
  // Release SQLite's Windows file locks before the temp directory teardown.
  let db = null
  t.after(() => db?.close())
  const root = await tempDataFolder(t)
  db = require('../../app/lib/sqlite').createDb(root, 'default_user')
  const { dbAction } = withChatFiles(db.dbAction)
  const table = 'aiChatHistory'
  const id = { _id: 'old-turn' }
  const dataUrl = 'data:image/webp;base64,AQID'
  await db.dbAction(table, 'insert', { ...id, chatSessionId: 'legacy', attachments: [{ dataUrl }] })
  const [a, b] = await Promise.all([dbAction(table, 'find', {}), dbAction(table, 'find', {})])
  assert.deepEqual(a, b)
  assert.ok(a[0].attachments[0].imageFile)
  assert.equal(a[0].attachments[0].dataUrl, undefined)
  assert.deepEqual(await db.dbAction(table, 'findOne', id), a[0])
  const dir = path.join(root, 'ai-chat', 'legacy')
  assert.deepEqual(await fs.readdir(dir), [a[0].attachments[0].imageFile])
  await dbAction(table, 'remove', id)
  assert.equal(await db.dbAction(table, 'findOne', id), null)
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' })
})

test('budgets all stored and inline image bytes before reading any payload', async t => {
  const root = await tempDataFolder(t)
  const dir = path.join(root, 'ai-chat', 'size-test')
  await fs.mkdir(dir, { recursive: true })
  const file = 'a'.repeat(36) + '.image'
  const filename = path.join(dir, file)
  await fs.writeFile(filename, '')
  await fs.truncate(filename, 5 * 1024 * 1024 + 28)
  const ref = { type: 'image_url', imageRef: { sessionId: 'size-test', file } }
  const content = [
    ...Array(4).fill(ref),
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AQ==' } }
  ]
  const reads = t.mock.method(fs, 'readFile', () => { throw new Error('unexpected payload read') })
  await assert.rejects(resolveChatImages([{ role: 'user', content }]), /exceed 20 MiB/)
  assert.equal(reads.mock.callCount(), 0)
})

test('saving recreates the directory when the last image is deleted before open', async t => {
  const root = await tempDataFolder(t)
  const row = { chatSessionId: 'race', attachments: [{ dataUrl: 'data:image/png;base64,AQID' }] }
  const previous = await saveChatImageTurn(row, () => {})
  const open = fs.open.bind(fs)
  let removed = false
  t.mock.method(fs, 'open', async (...args) => {
    if (!removed) {
      removed = true
      await removeChatImageFiles(previous)
    }
    return open(...args)
  })
  const saved = await saveChatImageTurn(row, () => {})
  assert.deepEqual(await fs.readdir(path.join(root, 'ai-chat', 'race')), [saved.attachments[0].imageFile])
})
