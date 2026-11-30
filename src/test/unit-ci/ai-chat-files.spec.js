const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { saveChatImageTurn, removeChatImageFiles, resolveChatImages, withChatFiles } = require('../../app/lib/ai-chat-files')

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
  const root = await tempDataFolder(t)
  const db = require('../../app/lib/sqlite').createDb(root, 'default_user')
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
