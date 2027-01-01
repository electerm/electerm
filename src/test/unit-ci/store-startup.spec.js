const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup (pre = {}) {
  const tabs = []
  const store = {
    config: { initDefaultTabOnStart: true },
    ipcOpenTab: tab => tabs.push(tab)
  }
  const window = { store, pre, et: {} }
  const { default: actions, addTabFromCommandLine } = await load.loadStoreModule('load-data', window, {
    '../common/constants': { infoTabs: { cmd: 'cmd' }, statusMap: { processing: 'processing' } },
    '../components/terminal/xterm-loader.ts': { preloadDefaultTerminal () {} },
    '../common/fetch-from-server': { initWsCommon: async () => {} },
    '../common/id-with-stamp': () => 'new',
    '../common/parse-int10': require('../../client/common/parse-int10.ts').default,
    '../common/parse-json-safe': require('../../client/common/parse-json-safe.ts').default,
    '../common/parse-quick-connect': require('../../client/common/parse-quick-connect.ts'),
    '../common/ssh-auth-fields.ts': require('../../client/common/ssh-auth-fields.ts'),
    '../components/bookmark-form/common/encodes': ['utf8']
  })
  Object.assign(store, actions)
  return { window, store, tabs, launch: opts => addTabFromCommandLine(store, opts) }
}

test('an init folder without argv applies only to a new default session', async () => {
  const { window, store, launch, tabs } = await setup()
  store.config.restoreSessionOnStart = true
  await launch({ options: { initFolder: '/unused' } })
  assert.equal(window.initFolder, undefined)
  window.et.restoreWindow = false
  await launch({ options: { initFolder: '/folder' } })
  assert.equal(window.initFolder, '/folder')
  assert.equal(tabs.length, 0)
})

test('command line SSH options work for host, alias and URL forms', async () => {
  const { tabs, launch } = await setup()
  for (const target of ['user@host.test', 'user@alias', 'ssh://user@host.test']) {
    await launch({ argv: [target], options: { privateKeyPath: 'identity' }, cwd: '/base' })
  }
  assert.equal(tabs.length, 3)
  for (const tab of tabs) {
    assert.equal(tab.authType, 'privateKey')
    assert.equal(tab.privateKeyPath, '/base/identity')
  }
  await assert.rejects(launch({
    argv: ['user@host.test'], options: { opts: JSON.stringify({ privateKeyPath: {} }) }
  }), /privateKeyPath/)
  assert.equal(tabs.length, 3)
})

test('two SSH previews share the pending request and a later reload reads again', async () => {
  let reads = 0
  const { store } = await setup({
    async runGlobalAsync (name) {
      assert.equal(name, 'loadSshConfig')
      return [{ host: 'host-' + ++reads }]
    }
  })
  const first = store.fetchSshConfigItems()
  assert.equal(store.fetchSshConfigItems(), first)
  assert.equal((await first)[0].host, 'host-1')
  await store.fetchSshConfigItems()
  assert.equal(store.sshConfigs[0].host, 'host-2')
})

test('database upgrade runs after migration and restarts once', async () => {
  const calls = []
  const store = { restart () { calls.push('restart') } }
  const window = {
    store,
    pre: {
      async runGlobalAsync (name) {
        calls.push(name)
        if (name === 'checkMigrate') return true
        if (name === 'checkDbUpgrade') return { dbVersion: '1', packVersion: '2' }
      }
    }
  }
  const { checkForDbUpgrade } = await load('db-upgrade', window, {
    '../components/common/modal': { info: () => ({ update () {}, destroy () {} }) },
    '../common/wait': async () => {}
  })
  store.isSecondInstance = true
  assert.equal(await checkForDbUpgrade(), false)
  assert.equal(calls.length, 0)
  store.isSecondInstance = false
  assert.equal(await checkForDbUpgrade(), true)
  assert.equal(window.migrating, true)
  assert.deepEqual(calls, ['checkDbUpgrade', 'checkMigrate', 'migrate', 'doUpgrade', 'restart'])
})

test('an unavailable file bridge reports an error and does not open a Spice session', async () => {
  const errors = []
  const { openVvFile } = await load.loadStoreModule('open-vv-file', {}, {
    '../components/common/message': { error: message => errors.push(message) },
    '../common/fs': {}
  })
  assert.equal(await openVvFile({ ipcOpenTab: assert.fail }, '/console.vv'), null)
  assert.match(errors[0], /File access unavailable/)
})

test('desktop startup only receives an executable directory on Windows', async () => {
  const globs = { config: {} }
  const { store } = await setup({ runGlobalAsync: async () => globs })
  store.zoom = () => {}
  await store.initApp()
  assert.equal(store.exePath, '')
  globs.exePath = 'C:\\Electerm'
  await store.initApp()
  assert.equal(store.exePath, globs.exePath)
})

test('a bare --title flag never becomes a boolean title', async () => {
  const { tabs, launch } = await setup()
  for (const target of ['user@host.test', 'user@alias']) {
    await launch({ argv: [target], options: { title: true } })
    assert.notEqual(tabs.at(-1).title, true)
    await launch({ argv: [target], options: { title: 'Work' } })
    assert.equal(tabs.at(-1).title, 'Work')
  }
})

test('CLI launch rejects malformed jump hosts before creating a tab', async () => {
  const { tabs, launch } = await setup()
  for (const target of ['user@host.test', 'user@alias', 'ssh://user@host.test']) {
    for (const connectionHoppings of ['jump', [null], [{ host: 4 }], [{ identityFiles: [4] }]]) {
      await assert.rejects(launch({
        argv: [target], options: { opts: JSON.stringify({ connectionHoppings }) }
      }), /Invalid SSH/)
    }
  }
  assert.equal(tabs.length, 0)
  const connectionHoppings = [{ host: 'jump', identityFiles: ['key'] }]
  await launch({ argv: ['user@host.test'], options: { opts: JSON.stringify({ connectionHoppings }) } })
  assert.deepEqual(tabs[0].connectionHoppings, connectionHoppings)
})
