const resolveClientImport = require('../common/resolve-client-import')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolvePageSettings = require('../common/resolve-page-settings')

// Load the renderer store in Node, replacing the UI, database and IPC boundary.
async function loadSyncStore () {
  const stubs = {
    '../common/constants': `export const packInfo = {}, settingMap = {}, syncDataMaps = {},
      syncTypes = { cloud: 'cloud', custom: 'custom', webdav: 'webdav' }`,
    '../components/common/message': 'export default window.message',
    '../common/fetch-from-server': 'export default async () => window.reply',
    '../common/db': 'export const update = null, getData = null',
    '../common/download': 'export default null',
    '../common/import-task': 'export const runImportTask = null',
    '../components/setting-sync/transfer-confirmation': 'export const confirmUnencryptedTransfer = null'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (/\/client\/store\/sync(-settings)?\.js$/.test(context.parentURL)) {
        if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
        if (name.startsWith('../common/')) return resolveClientImport(name, context, next)
      }
      return resolvePageSettings(name, context, next)
    }
  })
  try {
    const { default: createSyncMethods } = await import('../../client/store/sync.js')
    return createSyncMethods()
  } finally {
    hook.deregister()
  }
}

test('automatic uploads reuse one warning per provider and prioritize storage', async t => {
  const warnings = []
  global.window = {
    et: {},
    pre: { osInfo: () => [] },
    message: { warning: warning => warnings.push(warning) },
    reply: 'ok'
  }
  t.after(() => { delete global.window })
  const store = await loadSyncStore()
  window.store = store
  store.config = {
    dataSyncSelected: 'settings',
    syncSetting: { autoSync: true },
    terminalBackgroundText: 'x'.repeat(1800 * 1024)
  }
  store.syncServerStatus = {}
  store.updateSyncSetting = t.mock.fn()

  assert.equal(await store.uploadSettingAction('cloud', true), true)
  window.reply = { storageWarning: { kb: 371, maxKb: 400 } }
  assert.equal(await store.uploadSettingAction('cloud', true), true)
  assert.equal(await store.uploadSettingAction('custom', true), true)

  assert.equal(warnings.length, 3)
  assert.ok(warnings[0].key)
  assert.equal(warnings[0].key, warnings[1].key)
  assert.notEqual(warnings[1].key, warnings[2].key)
  assert.match(warnings[0].content, /2048KB/)
  assert.match(warnings[1].content, /371KB.*400KB/)
  assert.match(warnings[2].content, /2048KB/)
})
