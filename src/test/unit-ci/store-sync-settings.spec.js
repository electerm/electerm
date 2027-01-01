const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')

async function setup (t, config) {
  const hook = registerHooks({
    resolve (name, context, next) {
      // Use the real sync groups and providers without loading the renderer.
      return next(name === '../common/constants' ? '../common/constants/sync.ts' : name, context)
    }
  })
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { default: methods } = await import('../../client/store/sync-settings.ts')
  const store = { ...methods, config, setConfig: patch => Object.assign(config, patch) }
  global.window = { store }
  return store
}

test('provider tokens retain their field order and optional credentials', async t => {
  const store = await setup(t, {})
  assert.equal(store.getSyncToken('github'), undefined)
  store.config.syncSetting = {
    githubAccessToken: 'gh',
    giteeAccessToken: 'ge',
    giteeProxy: 'proxy',
    githubSyncPassword: 'password',
    cloudAccessToken: 'cloud',
    cloudApiUrl: 'https://cloud.example',
    cloudGistId: 'unused',
    customAccessToken: 'custom',
    customApiUrl: 'https://custom.example',
    customGistId: 'gist'
  }
  assert.equal(store.getSyncToken('github'), 'gh')
  assert.equal(store.getSyncToken('gitee'), 'ge')
  assert.equal(store.getSyncProxy('gitee'), 'proxy')
  assert.equal(store.getSyncPassword('github'), 'password')
  assert.equal(store.getSyncGistId('custom'), 'gist')
  assert.equal(store.getSyncToken('custom'), 'custom####https://custom.example####gist')
  assert.equal(store.getSyncToken('cloud'), 'cloud####https://cloud.example')
})

test('WebDAV tokens respect the saved origin and preserve legacy settings', async t => {
  const syncSetting = {
    webdavServerUrl: 'https://one.example/dav',
    webdavUsername: 'user',
    webdavPassword: 'password'
  }
  const store = await setup(t, { syncSetting })
  assert.equal(store.getSyncToken('webdav'), 'https://one.example/dav####user####password####false')
  syncSetting.webdavAuthOrigin = 'https://one.example'
  syncSetting.webdavServerUrl = 'https://ONE.example:443/other'
  syncSetting.webdavSkipVerify = true
  assert.equal(store.getSyncToken('webdav'), 'https://ONE.example:443/other####user####password####true')
  syncSetting.webdavServerUrl = 'https://two.example/dav'
  assert.equal(store.getSyncToken('webdav'), '')
})

test('selected groups expand into tables independently of shared preferences', async t => {
  const store = await setup(t, {
    dataSyncSelected: 'settings,bookmarks,unknown',
    fontSize: 12,
    syncSetting: { githubAccessToken: 'private' },
    tokenElecterm: 'local'
  })
  assert.deepEqual(store.getSyncConfig(), { dataSyncSelected: 'settings,bookmarks,unknown', fontSize: 12 })
  store.toggleDataSyncSelected('settings')
  assert.deepEqual(store.getDataSyncNames(), { names: ['bookmarks', 'bookmarkGroups'], syncConfig: false })
  const all = store.getDataSyncNames(true)
  assert.equal(all.syncConfig, true)
  assert.ok(all.names.includes('profiles'))
  assert.ok(!all.names.includes('config'))
})

test('an invalid or empty selection is recoverable without enabling other tables', async t => {
  const store = await setup(t, {})
  for (const value of [null, 1, {}, [], '']) {
    store.config.dataSyncSelected = value
    assert.deepEqual(store.getDataSyncNames(), { names: [], syncConfig: false })
    store.toggleDataSyncSelected('profiles')
    assert.equal(store.config.dataSyncSelected, 'profiles')
    store.toggleDataSyncSelected('profiles')
    assert.equal(store.config.dataSyncSelected, '')
    assert.ok(store.getDataSyncNames(true).names.includes('bookmarks'))
  }
})
