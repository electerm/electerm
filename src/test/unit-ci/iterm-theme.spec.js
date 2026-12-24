const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { listItermThemes } = require('../../app/lib/iterm-theme')

async function setup (t, request) {
  // Use the renderer's parser and Manate store without loading browser assets.
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === '../common/constants') {
        return { shortCircuit: true, url: 'data:text/javascript,export const settingMap = {terminalThemes:"terminalThemes"}' }
      }
      if (name === '../common/download') {
        return { shortCircuit: true, url: 'data:text/javascript,export default () => {}' }
      }
      return next(name.startsWith('.') && !name.endsWith('.js') ? name + '.js' : name, context)
    }
  })
  global.window = { translate: key => key, pre: { runGlobalAsync: request } }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { manage, exclude } = await import('manate')
  const { default: extend } = await import('../../client/store/terminal-theme.js')
  class Store {
    itermThemes = exclude([])
    _config = { theme: 'default' }
    getItems () { return [] }
  }
  extend(Store)
  window.store = manage(new Store())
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
  const { isManaged } = await import('manate')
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
