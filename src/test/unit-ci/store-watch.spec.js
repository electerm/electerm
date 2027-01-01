const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

// Run the real Manate watchers, profile observer and database adapter. Only
// the IPC and storage endpoints and browser UI imports need stand-ins.
async function setup (t, isWebApp = false) {
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === '../common/create-title' || name === './error-handler') {
        return { shortCircuit: true, url: 'data:text/javascript,export default () => {}' }
      }
      if (name === '../common/constants') return next('../common/constants/settings.ts', context)
      return resolveClientImport(name, context, next)
    }
  })
  const ipc = t.mock.fn(async () => ({ changed: true }))
  const storage = new Map()
  global.window = {
    pre: { runGlobalAsync: ipc, ipcOnEvent () {} },
    et: { isWebApp },
    refsStatic: new Map(),
    localStorage: { setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) }
  }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { manage } = await import('@electerm/manate')
  const { desktopDbNames } = await import('../../client/common/db-names.ts')
  const { observeProfile } = await import('../../client/store/profile-sync.ts')
  const { default: initWatch } = await import('../../client/store/watch.ts')
  const rows = Object.fromEntries(desktopDbNames.map(name => [name, []]))
  rows.bookmarks = [{ id: 1 }, { id: '1' }]
  for (const name of desktopDbNames) window.refsStatic.set('oldState-' + name, structuredClone(rows[name]))
  const store = window.store = manage({
    ...rows,
    _config: {},
    config: {},
    tabs: [],
    isSyncDownload: false,
    getItems: name => window.store[name],
    getTabs: () => [],
    getBaseTheme: () => ({ id: 1, themeConfig: {}, uiThemeConfig: {} }),
    focus () {},
    updateTabsStatus () {},
    updateLastDataUpdateTime () {},
    updateBatchInputSelectedTabIds () {}
  })
  initWatch(store, observeProfile(store))
  assert.equal(ipc.mock.callCount(), 0)
  return { store, ipc, storage }
}

test('profile watchers keep forced replacements separate from ordinary edits and skip-existing imports', async t => {
  const { store, ipc, storage } = await setup(t)
  assert.ok(window.watchaddressBookmarksLocal)
  assert.ok(!storage.has('local-addr-bookmark-keys'))
  const watcher = window.watchbookmarks
  watcher.stop()
  store.bookmarks[1].title = 'edited'
  watcher.overwriteIds = new Set([1])
  watcher.start()
  delete watcher.overwriteIds
  await watcher.r
  assert.deepEqual(ipc.mock.calls[0].arguments, ['commitProfileChange', 'bookmarks', {
    added: [{ id: 1 }],
    removed: [],
    updates: [[{ id: '1' }, { id: '1', title: 'edited' }]],
    skipExisting: undefined,
    overwrite: true,
    order: null
  }])
  assert.equal(store.bookmarksMap.get('1').title, 'edited')
  window.watchquickCommands.skipExisting = true
  store.quickCommands.push({ id: 'cmd' })
  delete window.watchquickCommands.skipExisting
  await window.watchquickCommands.r
  assert.equal(ipc.mock.calls[1].arguments[2].skipExisting, true)
})

test('web rollback reseeds the restored rows and advances the snapshot before each write settles', async t => {
  const { store, ipc, storage } = await setup(t, true)
  assert.equal(window.watchaddressBookmarksLocal, undefined)
  assert.equal(storage.get('local-addr-bookmark-keys'), '[]')
  const watcher = window.watchbookmarks
  watcher.stop()
  store.bookmarks = [{ id: 3 }]
  watcher.reseed()
  watcher.start()
  await watcher.r
  assert.equal(ipc.mock.callCount(), 0)
  store.bookmarks.push({ id: 4, title: 'first' })
  const first = watcher.r
  store.bookmarks[1].title = 'second'
  await Promise.all([first, watcher.r])
  assert.deepEqual(ipc.mock.calls.map(c => c.arguments), [
    ['dbAction', 'bookmarks', 'insert', [{ _id: 4, title: 'first' }]],
    ['dbAction', 'bookmarks', 'update', { _id: 4 }, { $set: { id: 4, title: 'second' } }, { upsert: false }],
    ['dbAction', 'data', 'update', { _id: 'bookmarks:order' }, { $set: { value: [3, 4] } }, { upsert: true }]
  ])
})

test('streaming edits coalesce against the already saved chat image row', async t => {
  const { store, ipc } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { saveChatImageTurn } = await import('../../client/common/db.ts')
  ipc.mock.mockImplementationOnce(async () => ({ attachments: [] }))
  const turn = await saveChatImageTurn({ id: 'turn', chatSessionId: 'chat', attachments: [] })
  const original = structuredClone(turn)
  store.aiChatHistory = [turn]
  t.mock.timers.tick(500)
  store.aiChatHistory = [{ ...turn, text: 'complete' }]
  t.mock.timers.tick(999)
  assert.equal(ipc.mock.callCount(), 1)
  t.mock.timers.tick(1)
  await window.watchaiChatHistory.r
  assert.equal(ipc.mock.callCount(), 2)
  const change = ipc.mock.calls[1].arguments[2]
  assert.deepEqual(change.added, [])
  assert.deepEqual(change.updates, [[original, { ...original, text: 'complete' }]])
  assert.deepEqual(change.order, { before: [], after: ['turn'] })
})
