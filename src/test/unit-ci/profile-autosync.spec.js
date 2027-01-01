const resolveClientImport = require('../common/resolve-client-import')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolvePageSettings = require('../common/resolve-page-settings')
const { setImmediate: settle } = require('node:timers/promises')

// Run the real profile observer, upload preparation and auto-sync scheduler.
// The other window's settings snapshot can arrive after the upload is cancelled.
async function setup (t, interval = 0) {
  const stubs = {
    '../common/constants': `export const packInfo = {}, settingMap = { setting: 'setting' }, modals = { setting: 'setting' }, settingPasswordsId = '',
      syncDataMaps = { bookmarks: ['bookmarks'], settings: [] }, syncTypes = { cloud: 'cloud' }`,
    '../components/common/message': 'export default { warning () {} }',
    '../components/common/ref': `export const refsStatic = {
      get: key => window.baselines.get(key), add: (key, rows) => window.baselines.set(key, rows)
    }`,
    '../common/fetch-from-server': 'export default request => window.upload(request)',
    '../common/db': 'export const update = null, dbNamesForSync = [\'bookmarks\'], getData = key => window.getData(key)',
    '../common/download': 'export default null',
    '../common/import-task': 'export const runImportTask = options => window.importTask(options)',
    '../components/setting-sync/transfer-confirmation': 'export const confirmUnencryptedTransfer = async () => true'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (/\/client\/store\/(profile-sync\.ts|sync(-settings)?\.ts)$/.test(context.parentURL)) {
        if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
        if (name.startsWith('../common/')) return resolveClientImport(name, context, next)
      }
      return resolvePageSettings(name, context, next)
    }
  })
  const snapshot = Promise.withResolvers()
  let notify
  const ipc = t.mock.fn(async name => {
    if (name === 'readProfile') return snapshot.promise
    if (name === 'commitProfileChange') return { changed: true }
    if (name === 'autoSyncDue') return true
  })
  global.window = {
    et: {},
    baselines: new Map([['oldState-bookmarks', [{ id: 'saved' }]]]),
    translate: k => k,
    pre: { osInfo: () => [], ipcOnEvent: (_, fn) => { notify = fn }, runGlobalAsync: ipc },
    upload: t.mock.fn(async () => 'ok'),
    getData: t.mock.fn()
  }
  const locks = t.mock.fn((name, options, run) => {
    if (locks.mock.callCount() > 3) throw new Error('unexpected auto-sync retry loop')
    return run({})
  })
  Object.defineProperty(navigator, 'locks', { value: { request: locks }, configurable: true })
  t.after(() => {
    hook.deregister()
    delete navigator.locks
    delete global.window
  })
  const { default: createSyncMethods } = await import('../../client/store/sync.ts')
  const { observeProfile } = await import('../../client/store/profile-sync.ts')
  const store = window.store = createSyncMethods()
  store.config = { fontSize: 12, syncSetting: { autoSync: true, autoSyncInterval: interval, cloudGistId: 'id' } }
  store.setConfig = patch => { store.config = { ...store.config, ...patch } }
  store.syncServerStatus = {}
  store.getItems = () => [{ id: 'saved' }]
  store.onError = t.mock.fn()
  const profile = observeProfile(store)
  profile.start()
  const changeProfile = name => notify(null, name)
  return { store, profile, locks, ipc, snapshot, changeProfile, changeConfig: () => changeProfile('config') }
}

test('a deferred preference update follows the new restore setting while preserving the editor', async t => {
  const { store, snapshot, changeConfig, ipc } = await setup(t)
  const close = window.et.deferProfileRefresh('config')
  changeConfig()
  snapshot.resolve({ fontSize: 18, restoreSessionOnStart: false })
  await settle()
  assert.equal(store.restoreSessionOverride, false)
  assert.equal(store.config.fontSize, 12)
  assert.equal(window.et.profileBusy(), true)
  assert.equal(ipc.mock.callCount(), 1)
  close()
  await settle()
  assert.equal(store.config.fontSize, 18)
  assert.equal(store.config.restoreSessionOnStart, false)
  assert.equal(store.restoreSessionOverride, undefined)
  assert.equal(window.et.profileBusy(), false)
})

test('a peer bookmark refresh keeps sorted disk rows separate from SSH upgrades and later edits', async t => {
  const { store, snapshot, changeProfile } = await setup(t)
  changeProfile('bookmarks')
  snapshot.resolve({
    tables: {
      bookmarks: {
        rows: [{ _id: '1', title: 'peer' }, { _id: 1, privateKeyPath: 'id_ed25519' }],
        order: [1, '1']
      }
    },
    lastDataUpdateTime: 123
  })
  await settle()
  assert.equal(store.onError.mock.callCount(), 0)
  assert.equal(store.lastDataUpdateTime, 123)
  assert.equal(store.bookmarks[0].authType, 'privateKey')
  assert.equal(store.bookmarksMap.get(1), store.bookmarks[0])
  assert.equal(store.bookmarksMap.get('1'), store.bookmarks[1])
  store.bookmarks[1].title = 'local'
  assert.deepEqual(window.baselines.get('oldState-bookmarks'), [
    { id: 1, privateKeyPath: 'id_ed25519' }, { id: '1', title: 'peer' }
  ])
})

test('replacement imports exclude manual and interval transfers through the final settings write', async t => {
  const { store, locks, ipc } = await setup(t, 5)
  let importing = false
  locks.mock.mockImplementation(async (name, options, run) => {
    assert.equal(name, 'electerm-auto-sync')
    if (importing) {
      assert.ok(options.ifAvailable)
      return run(null)
    }
    importing = true
    try {
      return await run({})
    } finally {
      importing = false
    }
  })
  // A peer sees the first table before the other watchers restart.
  const nextFrame = Promise.withResolvers()
  const write = Promise.withResolvers()
  window.importTask = async ({ onCommit }) => {
    await nextFrame.promise
    await onCommit()
    return {}
  }
  store.bookmarks = store.getItems('bookmarks')
  store.updateLastDataUpdateTime = t.mock.fn()
  store.importLegacyAIConfig = data => data
  const setConfig = store.setConfig
  store.setConfig = patch => {
    setConfig(patch)
    window.et.flushConfig()
  }
  // The importing window still shows 12. A peer may have saved a different
  // size, so restore every supplied preference, excluding machine-local keys.
  const config = { fontSize: 12, scrollback: 3000, host: 'other-machine' }
  const task = store.importAll({ fileContent: JSON.stringify({ config }) })
  await settle()
  assert.equal(window.et.profileBusy(), false)
  assert.equal(importing, true)
  assert.ok(!await store.runAutoSync(5))
  await assert.rejects(store.uploadSettingAction('cloud'), /finish importing/)
  await assert.rejects(store.downloadSettingAction('cloud'), /finish importing/)
  assert.equal(window.upload.mock.callCount(), 0)
  ipc.mock.mockImplementationOnce(() => write.promise)
  nextFrame.resolve({})
  await settle()
  assert.equal(store.config.scrollback, 3000)
  const commits = ipc.mock.calls.filter(c => ['commitProfileChange', 'restoreProfile'].includes(c.arguments[0]))
  assert.deepEqual(commits.map(c => c.arguments), [
    ['restoreProfile', { bookmarks: [{ id: 'saved' }] }, { fontSize: 12, scrollback: 3000 }]
  ])
  assert.equal(importing, true)
  write.resolve({ changed: true })
  await task
  assert.equal(importing, false)
  assert.equal(await store.runAutoSync(5), true)
  assert.equal(window.upload.mock.callCount(), 1)
})

test('one failed save does not release the import lock ahead of the other tables', async t => {
  const { profile, ipc } = await setup(t, 5)
  const first = Promise.withResolvers()
  const last = Promise.withResolvers()
  ipc.mock.mockImplementation((method, name) => method === 'readProfile'
    ? Promise.resolve({ tables: { bookmarks: { rows: [{ _id: 'saved' }] } } })
    : name === 'bookmarks' ? first.promise : last.promise)
  const saving = Promise.allSettled([profile.commit('bookmarks', {}), profile.commit('config', {})])
  let done = false
  const drained = assert.rejects(window.et.waitForProfileSaves(), /write failed/).then(() => { done = true })
  first.reject(new Error('write failed'))
  await settle()
  assert.equal(done, false)
  last.resolve({ changed: true })
  await Promise.all([saving, drained])
})

test('a peer edit during upload requeues the saved bookmark after the profile refresh', async t => {
  const { store, profile, locks, snapshot, changeConfig } = await setup(t)
  window.getData.mock.mockImplementationOnce(changeConfig)
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(locks.mock.callCount(), 1)
  assert.equal(window.upload.mock.callCount(), 0)
  assert.equal(window.et.profileBusy(), true)

  snapshot.resolve({ fontSize: 18 })
  await settle()
  assert.equal(store.onError.mock.callCount(), 0)
  assert.equal(locks.mock.callCount(), 2)
  assert.equal(window.upload.mock.callCount(), 1)
  const { files } = window.upload.mock.calls[0].arguments[0].args[1]
  assert.deepEqual(JSON.parse(files['bookmarks.json'].content), [{ id: 'saved' }])
  assert.equal(JSON.parse(files['userConfig.json'].content).fontSize, 18)
})

test('editing a shortcut sends only the binding changed in this window', async t => {
  const { store, profile, ipc } = await setup(t)
  store.setConfig({ shortcuts: { find: 'F2', copy: 'F3' } })
  await profile.saveConfig()
  store.setConfig({ shortcuts: { find: 'F2', copy: '' } })
  await profile.saveConfig()
  assert.deepEqual(ipc.mock.calls.at(-1).arguments[2], { patch: { shortcuts: { copy: '' } } })
  store.setConfig({ shortcuts: {} })
  await profile.saveConfig()
  assert.deepEqual(ipc.mock.calls.at(-1).arguments[2], { patch: { shortcuts: {} } })
})

test('a second shortcut editor cannot bind a key already saved for a different action', async t => {
  const { createProfileData } = require('../../app/lib/profile-data')
  const { shortcutPlatform } = await import('../../client/components/shortcuts/shortcut-utils.ts')
  const { store, profile, ipc } = await setup(t)
  const close = 'app_closeCurrentTab_' + shortcutPlatform
  const open = 'app_newTab_' + shortcutPlatform
  const key = 'ctrl+shift+alt+k'
  const config = { shortcuts: { [close]: key } }
  const main = createProfileData({
    tables: [],
    getConfig: () => config,
    saveUserConfig: patch => Object.assign(config, patch),
    notify () {}
  })
  ipc.mock.mockImplementation((method, name, change) => method === 'readProfile'
    ? structuredClone(config)
    : main.commit(2, name, structuredClone(change)))
  store.setConfig({ shortcuts: { [open]: key }, fontSize: 16 })
  await profile.saveConfig()
  await settle()
  assert.deepEqual(config, { shortcuts: { [close]: key }, fontSize: 16 })
  assert.deepEqual(store.config.shortcuts, config.shortcuts)
  assert.equal(store.onError.mock.callCount(), 1)
  store.setConfig({ shortcuts: { [close]: key, [open]: 'ctrl+shift+alt+j' } })
  await profile.saveConfig()
  assert.deepEqual(config.shortcuts, { [close]: key, [open]: 'ctrl+shift+alt+j' })
})

test('a stale first sync account replaces only its own provider, including blank fields', async t => {
  const { createProfileData } = require('../../app/lib/profile-data')
  const { store, profile, ipc } = await setup(t)
  const config = structuredClone(store.config)
  const main = createProfileData({
    tables: [],
    getConfig: () => config,
    saveUserConfig: patch => Object.assign(config, patch),
    notify () {}
  })
  ipc.mock.mockImplementation((_, name, change) => main.commit(2, name, structuredClone(change)))
  // The form opened while GitHub was unset. A peer configured two providers
  // before the first window submitted a different gist without a password.
  Object.assign(config.syncSetting, {
    githubGistId: 'peer',
    githubSyncPassword: 'peer-password',
    githubLastSyncTime: 12,
    giteeAccessToken: 'other-provider'
  })
  await store.updateSyncSetting({ githubGistId: 'mine', githubAccessToken: 'mine', githubSyncPassword: '' })
  await profile.saveConfig()
  assert.deepEqual(config.syncSetting, {
    ...store.config.syncSetting, githubLastSyncTime: 12, giteeAccessToken: 'other-provider'
  })
  config.syncSetting.githubAccessToken = 'rotated'
  await store.updateSyncSetting({ githubLastSyncTime: 13 })
  await profile.saveConfig()
  assert.equal(config.syncSetting.githubAccessToken, 'rotated')
  assert.equal(config.syncSetting.githubLastSyncTime, 13)
  store.syncType = 'github'
  await store.handleClearSyncSetting()
  await profile.saveConfig()
  assert.deepEqual(config.syncSetting, { ...store.config.syncSetting, giteeAccessToken: 'other-provider' })
})

test('only persisted changes trigger an automatic upload', async t => {
  const { profile, ipc } = await setup(t)
  ipc.mock.mockImplementationOnce(async () => ({ changed: false }))
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(window.upload.mock.callCount(), 0)
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(window.upload.mock.callCount(), 1)
})

test('a failed upload does not continuously retry on-change sync', async t => {
  const { store, profile, locks } = await setup(t)
  window.upload.mock.mockImplementation(async () => { throw new Error('offline') })
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(store.onError.mock.callCount(), 1)
  assert.equal(locks.mock.callCount(), 1)
  assert.equal(window.upload.mock.callCount(), 1)
})

test('manual transfers wait for local writes and refuse a deferred peer snapshot', async t => {
  const { profile, store, ipc, changeConfig, snapshot } = await setup(t)
  const write = Promise.withResolvers()
  ipc.mock.mockImplementationOnce(() => write.promise)
  const saving = profile.commit('config', {})
  const downloading = store.downloadSettingAction('cloud')
  await settle()
  assert.equal(window.upload.mock.callCount(), 0)
  changeConfig()
  write.resolve({ changed: true })
  await saving
  await assert.rejects(downloading, /Close open editors/)
  await assert.rejects(store.uploadSettingAction('cloud'), /Close open editors/)
  assert.equal(window.upload.mock.callCount(), 0)
  snapshot.resolve({ fontSize: 30 })
  await settle()
  assert.equal(store.config.fontSize, 30)
})

test('pausing an import invalidates an in-flight upload and retries after the watcher restarts', async t => {
  const { profile, store } = await setup(t)
  const watcher = { start () {}, stop () {} }
  profile.track('bookmarks', watcher)
  window.getData.mock.mockImplementationOnce(() => watcher.stop())
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(window.upload.mock.callCount(), 0)
  await assert.rejects(store.uploadSettingAction('cloud'), /finish importing/)
  assert.equal(window.upload.mock.callCount(), 0)
  watcher.start()
  await settle()
  assert.equal(window.upload.mock.callCount(), 1)
  assert.equal(store.onError.mock.callCount(), 0)
})

test('a local edit supersedes a manual upload that is still collecting the old rows', async t => {
  const { profile, store } = await setup(t)
  const order = Promise.withResolvers()
  window.getData.mock.mockImplementationOnce(() => order.promise)
  const transfer = store.uploadSetting('cloud')
  await settle()
  assert.equal(window.getData.mock.callCount(), 1)
  store.getItems = () => [{ id: 'newer' }]
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(window.upload.mock.callCount(), 0)
  order.resolve([])
  assert.equal(await transfer, false)
  await settle()
  assert.equal(window.upload.mock.callCount(), 1)
  const { files } = window.upload.mock.calls[0].arguments[0].args[1]
  assert.deepEqual(JSON.parse(files['bookmarks.json'].content), [{ id: 'newer' }])
})

test('a local edit during a manual download uploads after the stale download is cancelled', async t => {
  const { profile, store } = await setup(t)
  const response = Promise.withResolvers()
  window.upload.mock.mockImplementationOnce(() => response.promise)
  store.setItems = t.mock.fn()
  const download = store.downloadSetting('cloud')
  await profile.commit('bookmarks', {})
  await settle()
  assert.equal(window.upload.mock.callCount(), 1)
  response.resolve({ files: { 'bookmarks.json': { content: '[]' } } })
  await download
  await settle()
  assert.match(store.onError.mock.calls[0].arguments[0].message, /Local data changed/)
  assert.equal(store.setItems.mock.callCount(), 0)
  assert.equal(window.upload.mock.callCount(), 2)
  const { files } = window.upload.mock.calls[1].arguments[0].args[1]
  assert.deepEqual(JSON.parse(files['bookmarks.json'].content), [{ id: 'saved' }])
})

test('applying the downloaded rows does not trigger an upload back to the provider', async t => {
  const { profile, store } = await setup(t)
  window.upload.mock.mockImplementationOnce(async () => ({ files: { 'bookmarks.json': { content: '[]' } } }))
  store.setItems = t.mock.fn(name => profile.commit(name, {}))
  await store.downloadSetting('cloud')
  await settle()
  assert.equal(store.onError.mock.callCount(), 0)
  assert.equal(store.setItems.mock.callCount(), 1)
  assert.equal(window.upload.mock.callCount(), 1)
})

test('a download cannot replace rows during an import, even if it finishes after cancellation', async t => {
  const { profile, store } = await setup(t)
  const watcher = { start () {}, stop () {} }
  profile.track('bookmarks', watcher)
  const response = Promise.withResolvers()
  const files = { 'bookmarks.json': { content: '[]' } }
  window.upload.mock.mockImplementation(() => response.promise)
  store.setItems = t.mock.fn()
  const download = store.downloadSettingAction('cloud')
  watcher.stop()
  await assert.rejects(store.downloadSettingAction('cloud'), /finish importing/)
  assert.equal(window.upload.mock.callCount(), 1)
  watcher.start()
  response.resolve({ files })
  await assert.rejects(download, /Local data changed/)
  assert.equal(store.setItems.mock.callCount(), 0)
})

test('a cancelled upload does not consume the shared sync interval', async t => {
  const { store, snapshot, changeConfig, ipc } = await setup(t, 5)
  window.getData.mock.mockImplementationOnce(changeConfig)
  assert.equal(await store.runAutoSync(5), false)
  const recorded = () => ipc.mock.calls.filter(call => call.arguments[0] === 'recordAutoSync').length
  assert.equal(recorded(), 0)
  snapshot.resolve({ fontSize: 18 })
  await settle()
  assert.equal(await store.runAutoSync(5), true)
  assert.equal(recorded(), 1)
})

test('a stale download leaves the shared interval available but a network failure does not retry', async t => {
  const { store, snapshot, changeConfig, ipc } = await setup(t, 5)
  store.config.syncSetting.autoSyncDirection = 'download'
  store.setItems = t.mock.fn()
  const response = Promise.withResolvers()
  window.upload.mock.mockImplementationOnce(() => response.promise)
  const run = store.runAutoSync(5)
  await settle()
  assert.equal(window.upload.mock.callCount(), 1)
  changeConfig()
  snapshot.resolve({ fontSize: 18 })
  await settle()
  response.resolve({ files: { 'bookmarks.json': { content: '[]' } } })
  assert.equal(await run, false)
  const recorded = () => ipc.mock.calls.filter(call => call.arguments[0] === 'recordAutoSync').length
  assert.equal(recorded(), 0)
  assert.equal(store.setItems.mock.callCount(), 0)
  assert.equal(store.onError.mock.callCount(), 0)
  window.upload.mock.mockImplementationOnce(async () => { throw new Error('offline') })
  assert.equal(await store.runAutoSync(5), true)
  assert.equal(recorded(), 1)
  assert.equal(window.upload.mock.callCount(), 2)
  assert.equal(store.onError.mock.callCount(), 1)
})

test('a failed profile refresh waits for another notification before retrying the upload', async t => {
  const { profile, store, snapshot, changeConfig, ipc } = await setup(t)
  window.getData.mock.mockImplementationOnce(changeConfig)
  await profile.commit('bookmarks', {})
  await settle()
  snapshot.reject(new Error('read failed'))
  await settle()
  assert.equal(store.onError.mock.callCount(), 1)
  assert.equal(window.upload.mock.callCount(), 0)
  assert.equal(ipc.mock.calls.filter(call => call.arguments[0] === 'readProfile').length, 1)

  ipc.mock.mockImplementationOnce(async () => ({ fontSize: 18 }))
  changeConfig()
  await settle()
  assert.equal(store.config.fontSize, 18)
  assert.equal(window.upload.mock.callCount(), 1)
})

test('empty or malformed selections cannot transfer a status file alone or consume an interval', async t => {
  const { store, ipc, locks } = await setup(t, 5)
  for (const dataSyncSelected of [null, [], '', 'unknown']) {
    locks.mock.resetCalls()
    store.setConfig({ dataSyncSelected })
    await store.runAutoSync(5)
    await store.uploadSettingAction('cloud')
    await store.downloadSettingAction('cloud')
    assert.equal(window.upload.mock.callCount(), 0)
    assert.equal(store.config.syncSetting.cloudLastSyncTime, undefined)
    assert.ok(!ipc.mock.calls.some(call => call.arguments[0] === 'recordAutoSync'))
  }
  store.setConfig({ dataSyncSelected: 'settings' })
  assert.equal(await store.uploadSettingAction('cloud', true), true)
  assert.equal(window.upload.mock.callCount(), 1)
  const { files } = window.upload.mock.calls[0].arguments[0].args[1]
  assert.ok(files['userConfig.json'])
})

test('changing selected tables cancels downloads without consuming the auto-sync interval', async t => {
  const { store, snapshot, changeConfig, ipc } = await setup(t, 5)
  store.config.syncSetting.autoSyncDirection = 'download'
  store.setItems = t.mock.fn()
  const response = Promise.withResolvers()
  window.upload.mock.mockImplementationOnce(() => response.promise)
  const run = store.runAutoSync(5)
  await settle()
  changeConfig()
  snapshot.resolve({ dataSyncSelected: 'settings' })
  await settle()
  const files = { 'bookmarks.json': { content: '[]' } }
  response.resolve({ files })
  assert.equal(await run, false)
  assert.ok(!ipc.mock.calls.some(call => call.arguments[0] === 'recordAutoSync'))
  assert.equal(store.onError.mock.callCount(), 0)

  window.upload.mock.mockImplementationOnce(async () => {
    store.setConfig({ dataSyncSelected: 'bookmarks' })
    return { files }
  })
  await assert.rejects(store.downloadSettingAction('cloud'), /Local data changed/)
  assert.equal(store.setItems.mock.callCount(), 0)
})
