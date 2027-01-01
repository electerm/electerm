const resolveClientImport = require('../common/resolve-client-import')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolvePageSettings = require('../common/resolve-page-settings')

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
      if (/\/client\/store\/sync(-settings)?\.ts$/.test(context.parentURL)) {
        if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
        if (name.startsWith('../common/')) return resolveClientImport(name, context, next)
      }
      return resolvePageSettings(name, context, next)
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
  const { default: createSyncMethods } = await import('../../client/store/sync.ts')
  const { default: aiConfigs } = await import('../../client/store/ai-configs.ts')
  const store = window.store = { ...createSyncMethods(), ...aiConfigs }
  store.config = store._config = { ...require('../../app/common/config-default'), requireAuth: true }
  store.aiConfigs = []
  store.getItems = () => []
  store.setConfig = t.mock.fn()
  store.setTheme = t.mock.fn()
  store.getLangName = () => 'English'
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
    'non-finite font size': '{"config":{"fontSize":1e999}}',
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

test('malformed settings or collections cannot start a replacement import', async t => {
  const store = await setup(t)
  const backups = [
    { config: './settings.json' },
    { config: true },
    { config: 1 },
    { config: [] },
    { config: {} },
    { config: { host: '127.0.0.1', port: 3000 } },
    { config: { requireAuth: false } },
    { config: { activeAIConfigId: 'missing' } },
    { config: { apiKeyAI: '' } },
    { config: { baseURLAI: [] } },
    { config: { unrelatedOption: true } },
    { config: { syncSetting: null } },
    { config: { syncSetting: { autoSyncInterval: 'abc' } } },
    { config: { syncSetting: { autoSync: 'false' } } },
    { config: { syncSetting: { autoSyncDirection: 'invalid' } } },
    { config: { shortcuts: { terminal_copy_shortcut: [] } } },
    { config: { fontSize: 16, filePropsEnabled: 'name' } },
    { bookmarks: [], config: { filePropsEnabled: 'name' } },
    { config: { dataSyncSelected: [] } },
    { config: { fontSize: {} } },
    { config: { fontSize: -1 } },
    { config: { terminalBell: 'invalid' } },
    { config: { unseenTabOutput: 'invalid' } },
    { config: { cursorStyle: 'invalid' } },
    { config: { onStartSessions: [0] } },
    { config: { onStartSessions: [{}] } },
    { config: { shortcuts: [] } },
    { config: { rightClickBehavior: 'invalid' } },
    { bookmarks: [], config: { dataSyncSelected: [] } },
    { config: { fontSize: 16, syncSetting: null } },
    { bookmarks: [], config: null },
    { bookmarks: [], config: ['invalid'] },
    { config: { fontSize: 16 }, bookmarks: false },
    { quickCommands: [], bookmarkGroups: null },
    { bookmarks: {} }
  ]
  for (const backup of backups) {
    const fileContent = JSON.stringify(backup)
    store.onError.mock.resetCalls()
    await store.importAll({ fileContent })
    assert.equal(window.importTask.mock.callCount(), 0, fileContent)
    assert.equal(store.setConfig.mock.callCount(), 0, fileContent)
    assert.equal(store.onError.mock.callCount(), 1, fileContent)
    assert.deepEqual(store.aiConfigs, [], fileContent)
  }
})

test('import from file still takes a partial backup', async t => {
  const store = await setup(t)
  const backups = [
    { bookmarks: [] },
    { quickCommands: [{ id: 'q' }] },
    { config: { fontSize: 16, host: 'other-machine' } },
    { config: { useTerminalControlledTitle: true } },
    { config: { autoReconnectTerminal: true } },
    { config: { disableTabIndex: true } },
    { config: { copyWhenSelect: false } },
    { config: { terminalBell: 'tabIcon' } },
    { config: { unseenTabOutput: 'untilViewed' } },
    { config: { shortcuts: {} } },
    { config: { shortcuts: { terminal_copy_shortcut: 'ctrl+c', app_newTab_shortcutMac: '' } } },
    { config: { leftSideBarIcons: ['bookmarks', 'remoteHost', 'settingSync'] } },
    { config: { onStartSessions: 'workspace-id' } },
    { config: { dataSyncSelected: 'bookmarks' } },
    { config: { syncSetting: { autoSync: false } } },
    { config: { syncSetting: { autoSyncInterval: 15, autoSyncDirection: 'upload', webdavServerUrl: 'https://dav.example' } } },
    { bookmarks: [], config: store.config },
    { config: {}, bookmarks: [], quickCommands: [{ id: 'q' }] }
  ]
  for (const backup of backups) {
    const fileContent = JSON.stringify(backup)
    window.importTask.mock.resetCalls()
    await store.importAll({ fileContent })
    assert.equal(window.importTask.mock.callCount(), 1, fileContent)
    assert.equal(store.onError.mock.callCount(), 0, fileContent)
  }
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0], { fontSize: 16 })
})

test('startup bookmarks keep numeric and string IDs distinct', async t => {
  const store = await setup(t)
  const config = { onStartSessions: [42, '42'] }
  const bookmarks = config.onStartSessions.map(id => ({ id }))
  await store.importAll({ fileContent: JSON.stringify({ bookmarks, config }) })
  assert.equal(store.onError.mock.callCount(), 0)
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0], config)
})

test('legacy renderer and sidebar choices are upgraded before validation', async t => {
  const store = await setup(t)
  const bookmarks = [{ id: 'saved', host: 'example.org' }]
  const config = { ...store.config, rendererType: 'canvas', leftSideBarIcons: ['bookmarks', 'transferList', 'setting'] }
  await store.importAll({ fileContent: JSON.stringify({ bookmarks, config }) })
  assert.equal(store.onError.mock.callCount(), 0)
  const { steps } = window.importTask.mock.calls[0].arguments[0]
  assert.deepEqual(steps.find(step => step.label === 'bookmarks').items, bookmarks)
  assert.equal(store.setConfig.mock.calls[0].arguments[0].rendererType, 'dom')
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0].leftSideBarIcons, ['bookmarks', 'setting'])
})

test('legacy empty keyword rows do not block restoring bookmarks and completed rules', async t => {
  const store = await setup(t)
  const rule = { color: 'green', keyword: 'ok' }
  const config = { keywords: [{ color: 'red' }, rule] }
  const bookmarks = [{ id: 'saved' }]
  await store.importAll({ fileContent: JSON.stringify({ bookmarks, config }) })
  assert.equal(store.onError.mock.callCount(), 0)
  assert.equal(window.importTask.mock.callCount(), 1)
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0].keywords, [{ color: 'red', keyword: '' }, rule])
})

test('file import migrates the old right-click preference unless a modern value is supplied', async t => {
  const store = await setup(t)
  for (const [config, expected] of [
    [{ pasteWhenContextMenu: true }, 'paste'],
    [{ pasteWhenContextMenu: false }, 'context'],
    [{ pasteWhenContextMenu: true, rightClickBehavior: 'passthrough' }, 'passthrough']
  ]) {
    await store.importAll({ fileContent: JSON.stringify({ config }) })
    assert.deepEqual(store.setConfig.mock.calls.at(-1).arguments[0], { rightClickBehavior: expected })
  }
})

test('settings-only backups can select a saved AI account or migrate a legacy one', async t => {
  const store = await setup(t)
  store.aiConfigs = [{ id: 'saved' }]
  const saved = { activeAIConfigId: 'saved' }
  await store.importAll({ fileContent: JSON.stringify({ config: saved }) })
  assert.deepEqual(store.setConfig.mock.calls[0].arguments[0], saved)

  const config = { baseURLAI: 'https://ai.example', modelAI: 'example' }
  await store.importAll({ fileContent: JSON.stringify({ config }) })
  assert.equal(store.onError.mock.callCount(), 0)
  assert.equal(store.aiConfigs.length, 2)
  assert.equal(store.aiConfigs[1].modelAI, config.modelAI)
  assert.deepEqual(store.setConfig.mock.calls[1].arguments[0], { activeAIConfigId: store.aiConfigs[1].id })
})
