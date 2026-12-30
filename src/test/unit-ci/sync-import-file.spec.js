const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')

// Load the renderer store in Node, replacing the UI, database and IPC boundary.
// A web app import runs without the desktop's Web Lock.
async function setup (t) {
  const stubs = {
    '../common/constants': `export const packInfo = {}, settingMap = {}, syncTypes = {},
      syncDataMaps = { settings: ['config'], bookmarks: ['bookmarks', 'bookmarkGroups'], quickCommands: ['quickCommands'] }`,
    '../components/common/message': 'export default null',
    '../common/fetch-from-server': 'export default null',
    '../common/db': 'export const update = null, getData = null',
    '../common/download': 'export default null',
    '../common/import-task': 'export const runImportTask = options => window.importTask(options)',
    '../components/setting-sync/transfer-confirmation': 'export const confirmUnencryptedTransfer = null'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (context.parentURL?.endsWith('/client/store/sync.js')) {
        if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
        if (name.startsWith('../common/') && !name.endsWith('.js')) return next(name + '.js', context)
      }
      return next(name, context)
    }
  })
  global.window = {
    et: { isWebApp: true },
    translate: k => k,
    importTask: t.mock.fn(async () => ({}))
  }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { default: install } = await import('../../client/store/sync.js')
  class Store {}
  install(Store)
  const store = window.store = new Store()
  store.config = {}
  store.aiConfigs = []
  store.getItems = () => []
  store.setConfig = t.mock.fn()
  store.importLegacyAIConfig = config => config
  store.prepareBookmarkGroups = groups => groups
  store.onError = t.mock.fn()
  return store
}

test('import from file refuses a file that holds no data set and no settings', async t => {
  const store = await setup(t)
  const files = {
    'quick command export': '[{"id":"q","name":"uptime","command":"uptime"}]',
    'empty object': '{}',
    'settings from a sync folder': '{"theme":"default","fontSize":16}',
    null: 'null',
    'empty file': '',
    'not JSON': 'themeName=Foo'
  }
  for (const [name, fileContent] of Object.entries(files)) {
    store.onError.mock.resetCalls()
    await store.importAll({ fileContent })
    assert.equal(window.importTask.mock.callCount(), 0, name)
    assert.match(store.onError.mock.calls[0].arguments[0].message, /nothing was imported/, name)
  }
})

test('import from file still takes a partial backup', async t => {
  const store = await setup(t)
  const backups = [
    { bookmarks: [] },
    { quickCommands: [{ id: 'q' }] },
    { config: { fontSize: 16 } }
  ]
  for (const backup of backups) {
    await store.importAll({ fileContent: JSON.stringify(backup) })
  }
  assert.equal(window.importTask.mock.callCount(), backups.length)
  assert.equal(store.onError.mock.callCount(), 0)
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0], { fontSize: 16 })
})
