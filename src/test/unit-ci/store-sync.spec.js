const assert = require('node:assert/strict')
const { test } = require('node:test')
const load = require('../common/load-store-actions')

async function setup () {
  const items = [{ id: '42' }, { id: 12 }, { id: 42 }, { id: 'stray' }, { id: 'a' }]
  const order = [42, 'a', '42', 42]
  const captured = {}
  const store = {
    config: { syncSetting: { autoSync: true } },
    syncServerStatus: {},
    getDataSyncNames: () => ({ names: ['quickCommands'] }),
    getItems: () => items,
    setItems: (name, rows) => { captured[name] = rows },
    getSyncToken () {},
    getSyncGistId: () => 'test',
    getSyncProxy () {},
    getSyncPassword () {},
    setConfig () {}
  }
  const window = { store, et: { isWebApp: true }, pre: { osInfo: () => [] } }
  const createSyncMethods = await load('sync', window, {
    '../common/constants': { packInfo: {}, syncTypes: { github: 'github', webdav: 'webdav' }, settingMap: {} },
    '../common/db': { getData: () => order },
    '../common/fetch-from-server': async ({ func, args }) => {
      if (func === 'update') captured.upload = args[1].files
      return captured.reply || { id: 'test' }
    },
    '../common/download': (name, text) => { captured.backup = JSON.parse(text) },
    '../common/validate-import-ids.ts': require('../../client/common/validate-import-ids.ts'),
    '../common/init-data.ts': require('../../client/common/init-data.ts'),
    '../common/sync-data-codec': {
      ...require('../../client/common/sync-data-codec.ts'),
      async decryptSyncData (source) {
        if (source.startsWith('[')) return source
        if (!captured.decoded) throw new Error('Password required')
        return captured.decoded
      }
    },
    '../common/parse-json-safe': require('../../client/common/parse-json-safe.ts').default,
    '../components/setting-sync/transfer-confirmation': { confirmUnencryptedTransfer: async () => true },
    './backup-settings.ts': { isPlainRecord: require('lodash-es').isPlainObject },
    'json-deep-copy': require('json-deep-copy'),
    // The store constructs both options objects inside the VM. Compare them across realms.
    'fast-deep-equal': require('node:util').isDeepStrictEqual,
    'lodash-es': require('lodash-es'),
    '@electerm/manate': require('@electerm/manate'),
    dayjs: require('dayjs')
  })
  Object.assign(store, createSyncMethods())
  captured.reply = {
    id: 'test',
    files: {
      'quickCommands.json': { content: JSON.stringify(items) },
      'quickCommands.order.json': { content: JSON.stringify(order) }
    }
  }
  return { store, captured, items }
}

test('upload, backup and restore preserve first order positions, missing IDs and distinct numeric keys', async () => {
  const { store, captured, items } = await setup()
  const expected = [12, 'stray', 42, 'a', '42']
  const ids = rows => Array.from(rows, item => item.id)
  assert.equal(await store.uploadSettingAction('github'), true)
  assert.deepEqual(ids(JSON.parse(captured.upload['quickCommands.json'].content)), expected)
  await store.handleExportAllData()
  assert.deepEqual(ids(captured.backup.quickCommands), expected)
  await store.downloadSettingAction('github')
  assert.deepEqual(ids(captured.quickCommands), expected)
  assert.deepEqual(ids(items), ['42', 12, 42, 'stray', 'a'])
})

test('preview reads one snapshot and counts only rows shared with the selected table', async () => {
  const { store, captured } = await setup()
  captured.reply.files['quickCommands.json'].content = JSON.stringify([{ id: 42 }, { id: 'server' }])
  const { comparison } = await store.previewServerDataWithCompare('github')
  assert.equal(comparison.length, 1)
  assert.equal(comparison[0].common, 1)
  assert.equal(comparison[0].onlyLocal, 4)
  assert.equal(comparison[0].onlyServer, 1)
})

test('preview rejects malformed decoded data without displaying it or suggesting an empty table', async () => {
  const { store, captured } = await setup()
  const file = captured.reply.files['quickCommands.json']
  file.content = 'encrypted-file'
  for (const decoded of ['{"items":[{"id":"private"}]}', '[{"id":"private"}', '[null]', '[{"id":{"name":"private"}}]']) {
    captured.decoded = decoded
    await assert.rejects(store.previewServerDataWithCompare('github'), error => {
      assert.match(error.message, /quickCommands/)
      assert.doesNotMatch(error.message, /private/)
      return true
    })
  }
  delete captured.decoded
  const { comparison: [unreadable] } = await store.previewServerDataWithCompare('github')
  assert.equal(unreadable.encrypted, true)
  assert.equal(unreadable.serverPreview, undefined)
  file.content = ' [{"id":"private"}]'
  const { comparison } = await store.previewServerDataWithCompare('github')
  assert.doesNotMatch(JSON.stringify(comparison), /private/)
  file.content = '[{"_id":42},{"id":"a"},{}]'
  const { comparison: [legacy] } = await store.previewServerDataWithCompare('github')
  assert.equal(legacy.serverCount, 3)
  assert.equal(legacy.common, 2)
  assert.equal(legacy.onlyServer, 1)
})

test('preview rejects duplicate effective IDs the same way as download and permits unassigned IDs', async () => {
  const { store, captured } = await setup()
  const file = captured.reply.files['quickCommands.json']
  file.content = '[{"id":42},{"_id":42}]'
  await assert.rejects(store.previewServerDataWithCompare('github'), /Duplicate quickCommands ID/)
  await assert.rejects(store.downloadSettingAction('github'), /Duplicate quickCommands ID/)
  file.content = '[{"id":42},{"_id":"42"},{},{"id":""},{}]'
  const { comparison: [preview] } = await store.previewServerDataWithCompare('github')
  assert.equal(preview.common, 2)
  assert.equal(preview.onlyServer, 3)
})

test('WebDAV preview needs readable data and accepts a collection without a status file', async () => {
  const { store, captured } = await setup()
  store.getSyncToken = () => 'fixture'
  const { comparison } = await store.previewServerDataWithCompare('webdav')
  assert.equal(comparison[0].common, 5)
  for (const reply of [{ files: {} }, { files: { 'quickCommands.order.json': { content: '[]' } } }, { error: 'unavailable' }]) {
    captured.reply = reply
    await assert.rejects(store.previewServerDataWithCompare('webdav'), /No remote data/)
  }
})

test('partial WebDAV reads leave missing tables unavailable and still compare the ones returned', async () => {
  const { store, captured } = await setup()
  store.getSyncToken = () => 'fixture'
  store.getDataSyncNames = () => ({ names: ['quickCommands', 'profiles'] })
  for (const status of [undefined, { content: '{"lastSyncTime":1}' }]) {
    captured.reply.files['electerm-status.json'] = status
    const { comparison: [commands, profiles], serverData } = await store.previewServerDataWithCompare('webdav')
    assert.equal(commands.common, 5)
    assert.equal(profiles.serverCount, null)
    assert.equal(profiles.onlyLocal, undefined)
    assert.equal(serverData.profiles, undefined)
  }
})

test('a settings-only selection has no collection comparisons', async () => {
  const { store, captured } = await setup()
  store.getDataSyncNames = () => ({ names: [], syncConfig: true })
  captured.reply.files = { 'userConfig.json': { content: '{}' } }
  const { comparison } = await store.previewServerDataWithCompare('github')
  assert.equal(comparison.length, 0)
})

test('download keeps the local table selection when the remote selection is malformed', async () => {
  const { store, captured } = await setup()
  store.config.dataSyncSelected = 'settings'
  store.getDataSyncNames = () => ({ names: [], syncConfig: true })
  store.importLegacyAIConfig = data => data
  store.setConfig = data => Object.assign(store.config, data)
  captured.reply.files['userConfig.json'] = { content: '{"dataSyncSelected":null,"fontSize":14}' }
  await store.downloadSettingAction('github')
  assert.equal(store.config.fontSize, 14)
  assert.equal(store.config.dataSyncSelected, 'settings')
})
