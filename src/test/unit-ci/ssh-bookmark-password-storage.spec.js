const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { encrypt, decrypt } = require('../../app/lib/enc')

for (const adapter of ['sqlite', 'nedb']) {
  test(`saving an accepted SSH login preserves intervening edits with ${adapter}`, {
    skip: adapter === 'sqlite' && Number(process.versions.node.split('.')[0]) < 22
  }, async t => {
    const { openBookmarkSession, getBookmarkPasswordRequest, bookmarksToWrite } = await import('../../client/common/bookmark-password.js')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-bookmark-save-'))
    const oldPath = process.env.DATA_PATH
    process.env.DATA_PATH = root
    const oldWindow = global.window
    t.after(() => {
      if (oldPath === undefined) delete process.env.DATA_PATH
      else process.env.DATA_PATH = oldPath
      global.window = oldWindow
      fs.rmSync(root, { recursive: true, force: true })
    })

    const { createDb } = require('../../app/lib/' + adapter)
    const cipher = { enc: s => encrypt(s, 'test'), dec: s => decrypt(s, 'test') }
    const db = createDb(root, 'user', cipher).dbAction
    const editor = adapter === 'sqlite' ? createDb(root, 'user', cipher).dbAction : db
    const bookmark = { id: 'saved', host: 'original.example', username: 'tester' }
    const query = { _id: bookmark.id }
    const answer = { username: 'tester', password: 'accepted' }
    const store = {
      bookmarks: [{ ...bookmark }],
      config: {},
      tabs: [],
      updateTab (id, values) { Object.assign(this.tabs.find(t => t.id === id), values) },
      onError: assert.fail
    }
    let afterUpdate
    let editDuringUpdate
    global.window = {
      pre: {
        runGlobalAsync: async (action, table, op, ...args) => {
          if (op === 'update' && editDuringUpdate) {
            await editor(table, op, query, editDuringUpdate)
            editDuringUpdate = null
          }
          const result = await db(table, op, ...args)
          if (op === 'update' && afterUpdate) {
            afterUpdate()
            afterUpdate = null
          }
          return result
        }
      }
    }

    function login (id, gate) {
      const opts = { ...bookmark, tabId: id, srcId: bookmark.id, from: 'bookmarks', proxy: '' }
      store.tabs.push({ ...opts, id })
      return openBookmarkSession(opts, store, async () => {
        getBookmarkPasswordRequest(opts.bookmarkPasswordRequest).answers.set(id, answer)
        await gate
        return { acceptedPasswordPrompt: id }
      })
    }

    await db('bookmarks', 'insert', { _id: bookmark.id, ...bookmark })
    const changed = { ...bookmark, host: 'edited.example', password: 'replacement' }
    editDuringUpdate = changed
    await login('stale')
    const afterEdit = await db('bookmarks', 'findOne', query)
    assert.equal(afterEdit.host, changed.host)
    assert.equal(afterEdit.password, changed.password)
    assert.equal(store.tabs[0].password, undefined)

    await editor('bookmarks', 'update', query, { ...bookmark, title: 'renamed elsewhere' })
    let finishSecond
    const second = login('second', new Promise(resolve => { finishSecond = resolve }))
    await login('first')
    finishSecond()
    await second
    assert.equal(store.bookmarks[0].title, 'renamed elsewhere')
    assert.equal(store.bookmarks[0].password, answer.password)
    assert.deepEqual(store.tabs.slice(1).map(t => t.password), [answer.password, answer.password])
    assert.deepEqual(bookmarksToWrite(store.bookmarks), [])
    assert.equal((await db('bookmarks', 'findOne', query)).title, 'renamed elsewhere')

    await editor('bookmarks', 'update', query, { ...bookmark, color: 'blue' })
    store.bookmarks = [{ ...bookmark }]
    afterUpdate = () => { store.bookmarks[0].title = 'renamed here' }
    await login('renaming')
    const [merged] = bookmarksToWrite(store.bookmarks)
    assert.deepEqual(merged, { ...bookmark, ...answer, color: 'blue', title: 'renamed here' })
    await db('bookmarks', 'update', query, merged)
    assert.equal((await db('bookmarks', 'findOne', query)).password, answer.password)
  })
}
