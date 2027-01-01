const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

async function setup (t) {
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === '../common/term-of-use') {
        return { shortCircuit: true, url: 'data:text/javascript,export const requireTermOfUse = (_, accept) => accept()' }
      }
      if (name === '../components/common/message' || name === '../common/download') {
        return { shortCircuit: true, url: 'data:text/javascript,export default {}' }
      }
      return resolveClientImport(name, context, next)
    }
  })
  global.window = { translate: key => key, pre: {}, et: {} }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { default: createSettingMethods } = await import('../../client/store/setting.ts')
  window.store = { ...createSettingMethods(), _config: {} }
  return window.store
}

test('pending edits commit only keys still current and copy nested config values', async t => {
  const store = await setup(t)
  const first = store.prepareConfigPatch({ fontSize: 16, terminalInfos: ['cpu'] })
  const second = store.prepareConfigPatch({ fontSize: 18 })
  second.commit()
  const current = first.commit()
  assert.deepEqual(current, { terminalInfos: ['cpu'] })
  current.terminalInfos.push('mem')
  assert.deepEqual(store._config, { fontSize: 18, terminalInfos: ['cpu'] })
})

test('direct links open the selected editor and skip the desktop-only host in web mode', async t => {
  const store = await setup(t)
  const { settingRemoteId, settingSyncId, modals } = await import('../../client/common/constants/settings.ts')
  store.storeAssign = changes => Object.assign(store, changes)
  store.setSettingItem = item => { store.settingItem = item }
  window.et.isWebApp = true
  store.openRemoteHost()
  assert.equal(store.showModal, undefined)
  store.openSettingSync()
  assert.equal(store.settingItem.id, settingSyncId)
  assert.equal(store.settingMobileView, 'content')
  window.et.isWebApp = false
  store.openRemoteHost()
  assert.equal(store.settingItem.id, settingRemoteId)
  assert.equal(store.settingMobileView, 'content')
  store.openRemoteHost(false)
  assert.equal(store.showModal, modals.setting)
  store.openRemoteHost()
  assert.equal(store.showModal, modals.hide)
  assert.equal(store.settingMobileView, 'menu')
})

test('startup and the picker share one font scan, with a retry after failure', async t => {
  const store = await setup(t)
  const scan = Promise.withResolvers()
  const calls = []
  window.pre.runGlobalAsync = name => {
    calls.push(name)
    return calls.length === 1 ? scan.promise : Promise.resolve(['Mono'])
  }
  t.mock.method(console, 'log', () => {})
  const first = store.loadFontList()
  assert.equal(store.loadFontList(), first)
  scan.reject(new Error('unavailable'))
  assert.deepEqual(await first, [])
  assert.equal(window.et.fonts, undefined)
  assert.deepEqual(await store.loadFontList(), ['Mono'])
  assert.equal(await store.loadFontList(), window.et.fonts)
  assert.deepEqual(calls, ['loadFontList', 'loadFontList'])
})

test('bookmark and history selections respect zero batches and keep saved rows unchanged', async t => {
  const store = await setup(t)
  const opened = []
  store.addTab = tab => {
    opened.push(tab)
    return tab.id
  }
  store.currentLayoutBatch = 2
  store.bookmarks = [{ id: 5, sshSftpSplitView: true }]
  window.openTabBatch = 1
  assert.equal(store.onSelectBookmark('5'), undefined)
  assert.equal(window.openTabBatch, 1)
  const id = store.onSelectBookmark(5, 0, false)
  assert.equal(id, opened[0].id)
  assert.equal(opened[0].batch, 0)
  assert.equal(opened[0].sshSftpSplitView, false)
  assert.equal(store.bookmarks[0].sshSftpSplitView, true)
  assert.equal(window.openTabBatch, undefined)

  const history = { host: 'host', connectionHoppings: [{ privateKeyPath: 'key' }] }
  window.openTabBatch = 0
  store.onSelectHistory(history)
  assert.equal(opened[1].batch, 0)
  assert.equal(opened[1].connectionHoppings[0].authType, 'privateKey')
  assert.equal(history.connectionHoppings[0].authType, undefined)
  assert.equal(window.openTabBatch, undefined)
})
