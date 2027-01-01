const resolveClientImport = require('../common/resolve-client-import')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { listItermThemes } = require('../../app/lib/iterm-theme')

async function setup (t, request) {
  // Use the renderer's parser and Manate store without loading browser assets.
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === '../common/constants') {
        return { shortCircuit: true, url: 'data:text/javascript,export const settingMap = {terminalThemes:"terminalThemes"}, settingCommonId="", settingSyncId="", settingRemoteId="", modals={}' }
      }
      if (context.parentURL?.endsWith('/store/setting.ts') && name.startsWith('.') && !/[.][jt]s$/.test(name)) {
        return { shortCircuit: true, url: 'data:text/javascript,export default () => {}%3B export const requireTermOfUse=null' }
      }
      if (name === '../common/download') {
        return { shortCircuit: true, url: 'data:text/javascript,export default () => {}' }
      }
      return resolveClientImport(name, context, next)
    }
  })
  global.window = { translate: key => key, pre: { runGlobalAsync: request }, et: {} }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { manage, exclude } = await import('@electerm/manate')
  const { default: createTerminalThemeMethods } = await import('../../client/store/terminal-theme.ts')
  const { default: uiTheme } = await import('../../client/store/ui-theme.ts')
  const { default: createSettingMethods } = await import('../../client/store/setting.ts')
  class Store {
    itermThemes = exclude([])
    _config = { theme: 'default' }
    getItems () { return [] }
    updateConfig (conf) { this.setConfig(conf) }
  }
  window.store = manage(Object.assign(new Store(), createTerminalThemeMethods(), uiTheme, createSettingMethods()))
  return window.store
}

test('only load the selected scheme until a consumer requests the catalog', async t => {
  const calls = []
  const store = await setup(t, async (method, id) => {
    assert.equal(method, 'listItermThemes')
    const list = await listItermThemes(id)
    calls.push([id, list.length])
    return structuredClone(list)
  })
  const { isManaged } = await import('@electerm/manate')
  await store.loadActiveItermTheme()
  store._config.theme = 'custom'
  await store.loadActiveItermTheme()
  assert.deepEqual(calls, [])
  store._config.theme = 'iterm#3024 Day'
  await store.loadActiveItermTheme()
  await store.loadActiveItermTheme()
  assert.deepEqual(calls, [['iterm#3024 Day', 1]])
  assert.equal(store.getActiveTheme().uiThemeConfig.main, '#f7f7f7')
  assert.equal(isManaged(store.itermThemes), false)
  await Promise.all([store.fetchItermThemes(), store.fetchItermThemes()])
  await store.fetchItermThemes()
  assert.equal(calls.length, 2)
  assert.ok(store.itermThemes.length > 20)
  assert.equal(store.getActiveTheme().id, 'iterm#3024 Day')
  assert.equal(isManaged(store.itermThemes[0].tags), false)
})

test('a legacy host returning the whole list cannot overwrite a newer selection', async t => {
  const late = Promise.withResolvers()
  const legacy = ['themeName=One', 'themeName=Two']
  const store = await setup(t, async (_, id) => id === 'iterm#One' ? late.promise : legacy)
  store._config.theme = 'iterm#One'
  const first = store.loadActiveItermTheme()
  store._config.theme = 'iterm#Two'
  await store.loadActiveItermTheme()
  late.resolve(legacy)
  await first
  assert.equal(store.itermThemes.length, 1)
  assert.equal(store.getActiveTheme().name, 'Two')
  assert.deepEqual(store.getActiveTheme().tags, [])
})

test('host metadata can name an iTerm palette without a themeName line', async t => {
  const store = await setup(t, async () => [{ text: 'main=#345', name: 'One', tags: ['dark'] }])
  store._config.theme = 'iterm#One'
  await store.loadActiveItermTheme()
  assert.equal(store.getActiveTheme().name, 'One')
  assert.deepEqual(store.getActiveTheme().tags, ['dark'])
  assert.equal(store.getThemeConfig().background, '#345')
})

test('preview, widget and startup colors leave the saved selection intact', async t => {
  const store = await setup(t, () => assert.fail('preview requires no catalog'))
  store.themePreview = { id: 'online#1', name: 'Test', themeConfig: {}, uiThemeConfig: { main: '#123' } }
  assert.equal(store.getThemeConfig().background, '#123')
  store.widgetTheme = { themeConfig: { background: '#234' }, uiThemeConfig: { main: '#345' } }
  window.et.startupTheme = { main: '#456', text: '#fff', 'main-dark': '#333' }
  assert.equal(store.getBaseTheme().uiThemeConfig.main, '#123')
  assert.equal(store.getThemeConfig().background, '#234')
  assert.equal(store.getUiThemeConfig().main, '#456')
  store.configLoaded = true
  assert.equal(store.getUiThemeConfig().main, '#345')
  assert.equal(store.getActiveTheme().id, 'default')
})

test('a late single-theme reply cannot overwrite the catalog', async t => {
  const late = Promise.withResolvers()
  const store = await setup(t, async (_, id) => id ? late.promise : ['themeName=One', 'themeName=Two'])
  store._config.theme = 'iterm#One'
  const first = store.loadActiveItermTheme()
  await store.fetchItermThemes()
  late.resolve(['themeName=One'])
  await first
  assert.equal(store.itermThemes.length, 2)
  assert.equal(store.getActiveTheme().name, 'One')
})

test('a failed catalog request can be retried', async t => {
  const store = await setup(t, async () => { throw new Error('offline') })
  await assert.rejects(store.fetchItermThemes(), /offline/)
  window.pre.runGlobalAsync = async () => ['themeName=One']
  await store.fetchItermThemes()
  assert.equal(store.itermThemes[0].id, 'iterm#One')
})

test('a newer gallery selection supersedes only the theme in a pending settings patch', async t => {
  const store = await setup(t, () => assert.fail('local themes need no catalog'))
  const { commit } = store.prepareConfigPatch({ theme: 'iterm#3024 Day', keyword2FA: 'edited' })
  store.setTheme('defaultLight')
  assert.deepEqual(commit(), { keyword2FA: 'edited' })
  assert.equal(store.getActiveTheme().id, 'defaultLight')
  assert.equal(store._config.keyword2FA, 'edited')
})

test('reset cancels pending edits to unchanged defaults without discarding the theme', async t => {
  const store = await setup(t, (_, id) => listItermThemes(id))
  const { default: defaults } = await import('../../client/common/default-setting.ts')
  store.setConfig({ disableConnectionHistory: false, hotkey: defaults.hotkey })
  const pending = store.prepareConfigPatch({ theme: 'iterm#3024 Day', disableConnectionHistory: true, hotkey: '' })
  await store.fetchItermThemes()
  store.cancelPendingConfigChanges(defaults)
  assert.equal(pending.isCurrent('hotkey'), false)
  assert.deepEqual(pending.commit(), { theme: 'iterm#3024 Day' })
  assert.equal(store._config.disableConnectionHistory, false)
})

test('theme repair replaces built-in palettes and fills only missing UI colors', async t => {
  const store = await setup(t, assert.fail)
  const existing = { id: 'custom', uiThemeConfig: { main: '#123' } }
  const [builtin, custom, legacy] = store.fixThemes([
    { id: 'default', uiThemeConfig: { 'terminal-background': '#123' } },
    existing,
    { id: 1 }
  ])
  assert.equal(builtin.uiThemeConfig['terminal-background'], undefined)
  assert.deepEqual(custom.uiThemeConfig, { main: '#123' })
  assert.deepEqual(legacy.uiThemeConfig, builtin.uiThemeConfig)
  assert.notEqual(legacy.uiThemeConfig, builtin.uiThemeConfig)
  assert.equal(legacy.themeConfig, undefined)
})
