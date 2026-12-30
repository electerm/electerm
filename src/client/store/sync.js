/**
 * sync data to github gist related
 */

import { bindWebdavCredentials, webdavOrigin } from '../common/webdav-origin'
import { get, pick, debounce, isPlainObject } from 'lodash-es'
import equal from 'fast-deep-equal'
import copy from 'json-deep-copy'
import { action } from 'manate'
import {
  settingMap, packInfo, syncTypes, syncDataMaps
} from '../common/constants'
import {
  checkSyncPayloadSize, tooLargeMessage, nearLimitMessage, storageLimitMessage
} from '../common/sync-payload-limit'
import message from '../components/common/message'
import { update, getData } from '../common/db'
import fetch from '../common/fetch-from-server'
import download from '../common/download'
import { confirmUnencryptedTransfer } from '../components/setting-sync/transfer-confirmation'
import { fixBookmarks } from '../common/db-fix'
import { collectUncategorizedBookmarks } from '../common/bookmark-uncategorized'
import dayjs from 'dayjs'
import defaultSettings from '../common/default-setting.js'
import { getRightClickBehavior, rightClickBehaviorList } from '../common/right-click-behavior.js'
import { aiConfigDefaults } from '../components/ai/ai-config-props.js'
import parseJsonSafe from '../common/parse-json-safe'
import { runImportTask } from '../common/import-task'
import { normalizeImportIds } from '../common/validate-import-ids.js'
import { encodeSyncData, decryptSyncData, isJSONArray } from '../common/sync-data-codec'

const e = window.translate

// Only an outdated profile snapshot warrants an automatic retry. An ordinary
// failed transfer also returns false and must wait for the next sync trigger.
const staleProfile = Symbol('stale profile')
const syncLock = 'electerm-auto-sync'
const pendingProfileMessage = 'Profile changes are pending. Close open editors or finish importing, then try syncing again.'

function guardTransfer (transfer) {
  return async (type, automatic = false) => {
    const run = async () => {
      if (window.et?.profileBusy?.()) {
        await window.et.waitForProfileSaves()
        if (window.et.profileBusy()) {
          if (automatic) return staleProfile
          throw new Error(pendingProfileMessage)
        }
      }
      return transfer(type, automatic)
    }
    // Automatic jobs already hold the exclusive lock. Manual transfers can
    // run together, but must not use another window's half-imported profile.
    if (automatic || window.et.isWebApp) return run()
    return navigator.locks.request(syncLock, { mode: 'shared', ifAvailable: true }, lock => {
      if (!lock) throw new Error(pendingProfileMessage)
      return run()
    })
  }
}

const {
  version: packVer
} = packInfo

// Server- and machine-local config keys that must never be overwritten by an
// imported/synced config, because they describe *this* install. Overwriting
// tokenElecterm in particular breaks every subsequent WebSocket connection
// (terminals, sftp, transfers) because the token no longer matches the
// server's JWT secret, causing connections to silently fail verification — the
// terminal appears to connect but input never works until the app is
// restarted. `sessionLogPath` is the same shape of mistake in the filesystem:
// a full-data import carries `C:\Users\<someone else>\Documents\electerm` over
// from the machine that exported it, and an unwritable log dir used to take
// the session down with it (#4688). Keep the path local to the install, the
// per-OS default (`default-log-path.js`) covers a machine that has none.
const localConfigKeys = [
  'tokenElecterm',
  'host',
  'port',
  'server',
  'wsHost',
  'wsPort',
  'useSystemTitleBar',
  'sessionLogPath',
  // Automatic downloads must be enabled locally, not by an imported path.
  'terminalDownloadDirectory'
]

function stripLocalConfigKeys (conf) {
  if (!conf || typeof conf !== 'object') return conf
  const safe = { ...conf }
  for (const k of localConfigKeys) {
    delete safe[k]
  }
  return safe
}

async function applyImportedConfig (store, config, { fromBackup = false, names } = {}) {
  if (!config || typeof config !== 'object') {
    if (names) return window.et.restoreProfile(names, {})
    return
  }
  const clean = store.importLegacyAIConfig(stripLocalConfigKeys(config))
  if (fromBackup && typeof clean.pasteWhenContextMenu === 'boolean') {
    clean.rightClickBehavior = getRightClickBehavior(clean)
    delete clean.pasteWhenContextMenu
  }
  // Settings can be synced independently of the AI configuration records.
  if (clean.activeAIConfigId && !store.aiConfigs.some(item => item.id === clean.activeAIConfigId)) {
    delete clean.activeAIConfigId
  }
  // Only a full backup carries provider settings. Enabling auto sync from
  // a backup needs the same confirmation as turning on the switch.
  if (!fromBackup) delete clean.syncSetting
  const enableAutoSync = clean.syncSetting?.autoSync && !store.config.syncSetting?.autoSync
  if (enableAutoSync) clean.syncSetting = { ...clean.syncSetting, autoSync: false }
  if (names) await window.et.restoreProfile(names, clean)
  else store.setConfig(clean)
  if (config.theme) {
    store.setTheme(config.theme)
  }
  if (enableAutoSync) return store.updateSyncSetting({ autoSync: true })
}

// Preferences outside the renderer defaults, plus the workspace form of
// onStartSessions. The running profile also contains machine-only state.
const extraSettings = {
  boolean: [
    'debug', 'disableKeywordHighlight', 'copyWhenSelect', 'pasteWhenContextMenu',
    'rightClickSelectsWord', 'mouseEventsRequireAlt', 'ctrlOrMetaOpenTerminalLink'
  ],
  string: ['theme', 'language', 'proxy', 'customCss', 'skipVersion', 'onStartSessions'],
  number: ['zoom', 'terminalTimeout']
}

// A settings-only import clears the collections. Require a preference we can
// restore, without running the legacy migration (which can add an account).
function hasBackupSettings (store, config) {
  return Object.entries(stripLocalConfigKeys(config)).some(([key, value]) => {
    if (key === 'activeAIConfigId') return value === '' || store.aiConfigs.some(item => item.id === value)
    if (Object.hasOwn(aiConfigDefaults, key)) {
      if (config.activeAIConfigId || value === aiConfigDefaults[key]) return false
      return key === 'contextLengthAI' ? Number.isFinite(value) : typeof value === 'string'
    }
    if (key === 'rightClickBehavior') return rightClickBehaviorList.includes(value)
    if (key === 'syncSetting' || key === 'shortcuts') return isPlainObject(value)
    if (Array.isArray(value)) {
      return Array.isArray(defaultSettings[key]) || key === 'favoriteThemeIds' || key === 'keywords'
    }
    if (value === null || typeof value === 'object') return false
    return typeof defaultSettings[key] === typeof value || extraSettings[typeof value]?.includes(key)
  })
}

function isBackupFile (store, data, names) {
  if (!isPlainObject(data)) return false
  const { config } = data
  if (Object.hasOwn(data, 'config')) {
    if (!isPlainObject(config)) return false
    if (Object.hasOwn(config, 'syncSetting') && !isPlainObject(config.syncSetting)) return false
    if (Object.hasOwn(config, 'dataSyncSelected') && typeof config.dataSyncSelected !== 'string') return false
  }
  const supplied = names.filter(name => Object.hasOwn(data, name))
  if (!supplied.length) return !!config && hasBackupSettings(store, config)
  return supplied.every(name => Array.isArray(data[name]))
}

function prepareImportedItems (store, name, rows) {
  rows = normalizeImportIds(rows, name)
  if (name === settingMap.terminalThemes) return store.fixThemes(rows)
  if (name === settingMap.bookmarks) return fixBookmarks(rows)
  if (name === settingMap.bookmarkGroups) return store.prepareBookmarkGroups(rows)
  return rows
}

function checkCloudPayloadSize (type, gistData) {
  if (type !== syncTypes.cloud && type !== syncTypes.custom) {
    return
  }
  const { kb, level } = checkSyncPayloadSize(gistData)
  if (level === 'over') {
    throw new Error(tooLargeMessage(kb))
  }
  if (level === 'warn') {
    return nearLimitMessage(kb)
  }
}

async function fetchData (type, func, args, token, proxy) {
  if (type === syncTypes.webdav && !token) throw new Error('Enter the WebDAV credentials for this server before syncing.')
  const data = {
    type,
    action: 'sync',
    func,
    args,
    token,
    proxy
  }
  return fetch(data)
}

function updateSyncServerStatusFromGist (store, gist, type) {
  const statusContent = get(gist, 'files["electerm-status.json"].content')
  const status = statusContent ? parseJsonSafe(statusContent) : undefined
  store.syncServerStatus[type] = status
}

function getUploadOptions (store, type) {
  return {
    token: store.getSyncToken(type),
    gistId: store.getSyncGistId(type),
    proxy: store.getSyncProxy(type),
    pass: store.getSyncPassword(type),
    ...store.getDataSyncNames()
  }
}

function autoUploadEnabled (store) {
  const settings = store.config.syncSetting
  return settings?.autoSync && settings.autoSyncDirection !== 'download'
}

export default (Store) => {
  let pendingAutoSyncEnable
  const pendingTransfers = new Set()

  async function trackTransfer (transfer) {
    const { store } = window
    pendingTransfers.add(transfer)
    store.isSyncingSetting = true
    try {
      return await transfer
    } finally {
      pendingTransfers.delete(transfer)
      store.isSyncingSetting = pendingTransfers.size > 0
    }
  }

  Store.prototype.updateSyncSetting = async function (data, enteredWebdavOrigin) {
    const { store } = window
    if (data.autoSync === false) pendingAutoSyncEnable = undefined
    if (data.autoSync && !store.config.syncSetting?.autoSync) {
      if (pendingAutoSyncEnable) return
      const confirmation = confirmUnencryptedTransfer({ enableAutoSync: true })
      pendingAutoSyncEnable = confirmation
      try {
        if (!await confirmation || pendingAutoSyncEnable !== confirmation) return
      } finally {
        if (pendingAutoSyncEnable === confirmation) pendingAutoSyncEnable = undefined
      }
    }
    const current = store.config.syncSetting || {}
    const nd = Object.assign({}, copy(current), data)
    if (['webdavServerUrl', 'webdavUsername', 'webdavPassword'].some(key => Object.hasOwn(data, key))) {
      const submittedOrigin = data.webdavUsername && data.webdavPassword ? enteredWebdavOrigin : undefined
      bindWebdavCredentials(current, nd, submittedOrigin)
    }
    if (data.giteeGistId && !data.giteeSyncPassword) {
      delete nd.giteeSyncPassword
    }
    if (data.githubGistId && !data.githubSyncPassword) {
      delete nd.githubSyncPassword
    }
    store.setConfig({
      syncSetting: nd
    })
  }

  Store.prototype.getSyncToken = function (type) {
    if (type === syncTypes.custom || type === syncTypes.cloud) {
      const arr = ['AccessToken', 'ApiUrl']
      if (type === syncTypes.custom) {
        arr.push('GistId')
      }
      return arr.map(
        p => {
          return get(window.store.config, 'syncSetting.' + type + p)
        }
      ).join('####')
    }
    if (type === syncTypes.webdav) {
      // WebDAV token format: serverUrl####username####password####skipVerify
      const serverUrl = get(window.store.config, 'syncSetting.webdavServerUrl')
      const boundOrigin = window.store.config.syncSetting?.webdavAuthOrigin
      if (boundOrigin && boundOrigin !== webdavOrigin(serverUrl)) return ''
      const username = get(window.store.config, 'syncSetting.webdavUsername')
      const password = get(window.store.config, 'syncSetting.webdavPassword')
      const skipVerify = get(window.store.config, 'syncSetting.webdavSkipVerify') || false
      return [serverUrl, username, password, skipVerify].join('####')
    }
    return get(window.store.config, 'syncSetting.' + type + 'AccessToken')
  }

  Store.prototype.getSyncPassword = function (type) {
    return get(window.store.config, 'syncSetting.' + type + 'SyncPassword')
  }

  Store.prototype.getSyncGistId = function (type) {
    return get(window.store.config, 'syncSetting.' + type + 'GistId')
  }

  Store.prototype.getSyncProxy = function (type) {
    return get(window.store.config, 'syncSetting.' + type + 'Proxy')
  }

  Store.prototype.testSyncToken = async function (type) {
    const { store } = window
    store.isSyncingSetting = true
    const token = store.getSyncToken(type)
    const gist = await fetchData(
      type,
      'test',
      [],
      token,
      store.getSyncProxy(type)
    )
      .catch(err => {
        console.error(err)
        return err
      })
    store.isSyncingSetting = false
    return gist
  }

  // Store.prototype.createGist = async function (type) {
  //   const { store } = window
  //   store.isSyncingSetting = true
  //   const token = store.getSyncToken(type)
  //   const data = {
  //     description: 'sync electerm data',
  //     files: {
  //       'placeholder.js': {
  //         content: 'placeholder'
  //       }
  //     },
  //     public: false
  //   }
  //   const res = await fetchData(
  //     type, 'create', [data], token, store.getSyncProxy(type)
  //   ).catch(
  //     store.onError
  //   )
  //   if (res && type !== syncTypes.custom) {
  //     store.updateSyncSetting({
  //       [type + 'GistId']: res.id,
  //       [type + 'Url']: res.html_url
  //     })
  //   }
  //   store.isSyncingSetting = false
  // }

  Store.prototype.handleClearSyncSetting = async function () {
    const { store } = window
    const currentSyncType = store.syncType
    const currentSettings = store.config.syncSetting || {}
    // Create a new object without the current sync type's settings
    const updatedSettings = Object.keys(currentSettings).reduce((acc, key) => {
      if (!key.startsWith(currentSyncType)) {
        acc[key] = currentSettings[key]
      }
      return acc
    }, {})
    store.setConfig({
      syncSetting: updatedSettings
    })
  }

  // A Web Lock is shared by the desktop windows on the app origin and
  // released automatically when its document closes, even during a sync.
  Store.prototype.runAutoSync = async function (interval) {
    const { store } = window
    if (store.autoSyncReady === false || window.onSyncAll) return
    // A local edit may have invalidated an in-flight manual transfer.
    // Wait for it to release the provider before uploading the latest rows.
    while (pendingTransfers.size) await Promise.allSettled(pendingTransfers)
    const run = async () => {
      const { autoSync, autoSyncInterval, autoSyncDirection } = store.config.syncSetting || {}
      if (!autoSync || autoSyncInterval !== interval || window.onSyncAll) return
      if (window.et.profileBusy?.()) return false
      const result = autoSyncDirection === 'download'
        ? await store.downloadSettingAll()
        : await store.uploadSettingAll()
      return result !== staleProfile
    }
    if (window.et.isWebApp) return run()
    return navigator.locks.request(syncLock, { ifAvailable: !!interval }, async lock => {
      if (!lock) return
      if (window.et.profileBusy()) return false
      if (interval && !await window.pre.runGlobalAsync('autoSyncDue', interval)) return
      const started = await run()
      // A busy or closed renderer must not consume an entire interval.
      if (interval && started) await window.pre.runGlobalAsync('recordAutoSync')
      return started
    })
  }

  Store.prototype.uploadSettingAll = async function () {
    const { store, onSyncAll } = window
    if (store.autoSyncReady === false) {
      return
    }
    if (onSyncAll) {
      return
    }
    window.onSyncAll = true
    try {
      for (const type of Object.keys(syncTypes)) {
        if (!autoUploadEnabled(store)) break
        const destination = type === syncTypes.webdav
          ? store.config.syncSetting.webdavServerUrl
          : store.getSyncGistId(type)
        if (destination && await store.uploadSetting(type, true) === staleProfile) return staleProfile
      }
    } finally {
      window.onSyncAll = false
    }
  }

  Store.prototype.downloadSettingAll = async function () {
    const { store, onSyncAll } = window
    if (store.autoSyncReady === false) {
      return
    }
    if (onSyncAll) {
      return
    }
    window.onSyncAll = true
    try {
      for (const type of Object.keys(syncTypes)) {
        const destination = type === syncTypes.webdav
          ? store.config.syncSetting.webdavServerUrl
          : store.getSyncGistId(type)
        if (destination && await store.downloadSetting(type, true) === staleProfile) return staleProfile
      }
    } finally {
      window.onSyncAll = false
    }
  }

  Store.prototype.uploadSetting = async function (type, automatic = false) {
    if (window[type + 'IsSyncing']) {
      return false
    }
    window[type + 'IsSyncing'] = true
    const { store } = window
    store.isSyncUpload = true
    try {
      return await trackTransfer(store.uploadSettingAction(type, automatic))
    } catch (err) {
      store.onError(err)
      return false
    } finally {
      window[type + 'IsSyncing'] = false
      store.isSyncUpload = false
    }
  }

  Store.prototype.previewServerData = async function (type) {
    const { store } = window
    const token = store.getSyncToken(type)
    const gistId = store.getSyncGistId(type)

    // Handle WebDAV preview differently
    if (type === syncTypes.webdav) {
      const gist = await fetchData(
        type,
        'download',
        [],
        token,
        store.getSyncProxy(type)
      )
      if (gist && gist.files) {
        const statusContent = get(gist, 'files["electerm-status.json"].content')
        const status = statusContent ? parseJsonSafe(statusContent) : undefined
        store.syncServerStatus[type] = status
      }
      return gist
    }

    const gist = await fetchData(
      type,
      'getOne',
      [gistId],
      token,
      store.getSyncProxy(type)
    )
    updateSyncServerStatusFromGist(store, gist, type)
    return gist
  }

  Store.prototype.previewServerDataWithCompare = async function (type) {
    const { store } = window
    const token = store.getSyncToken(type)
    const gistId = store.getSyncGistId(type)
    const pass = store.getSyncPassword(type)
    const { names } = store.getDataSyncNames()

    // Get server data
    let serverGist
    if (type === syncTypes.webdav) {
      serverGist = await fetchData(
        type,
        'download',
        [],
        token,
        store.getSyncProxy(type)
      )
    } else {
      serverGist = await fetchData(
        type,
        'getOne',
        [gistId],
        token,
        store.getSyncProxy(type)
      )
    }

    // Update status
    if (type === syncTypes.webdav) {
      if (serverGist && serverGist.files) {
        const statusContent = get(serverGist, 'files["electerm-status.json"].content')
        const status = statusContent ? parseJsonSafe(statusContent) : undefined
        store.syncServerStatus[type] = status
      }
    } else {
      updateSyncServerStatusFromGist(store, serverGist, type)
    }

    // Compare data
    const comparison = []
    const localData = {}
    const serverData = {}

    for (const n of names) {
      // Get local data
      const localItems = store.getItems(n)
      localData[n] = localItems

      // Get server data
      let serverStr
      if (type === syncTypes.webdav) {
        serverStr = get(serverGist, `files["${n}.json"].content`)
      } else {
        serverStr = get(serverGist, `files["${n}.json"].content`)
      }

      let serverItems = []
      let encrypted = false
      let serverPreview = ''
      if (serverStr) {
        try {
          serverStr = await decryptSyncData(serverStr, pass, n)
          serverItems = JSON.parse(serverStr)
        } catch (e) {
          console.error(`Failed to parse server data for ${n}:`, e)
          // The server holds ciphertext we cannot read: no sync password
          // configured here, or a different one. Reporting it as "0 items"
          // reads as "the server is empty" and invites an upload that would
          // overwrite the encrypted data — surface the ciphertext instead.
          // (Plaintext JSON rejected by the fail-closed gate stays at 0.)
          if (!isJSONArray(serverStr)) {
            encrypted = true
            serverPreview = serverStr.slice(0, 80)
          }
        }
      }
      serverData[n] = serverItems

      // Find unique items
      const localIds = new Set(localItems.map(item => item.id))
      const serverIds = new Set(serverItems.map(item => item.id))

      const onlyLocal = localItems.filter(item => !serverIds.has(item.id))
      const onlyServer = serverItems.filter(item => !localIds.has(item.id))
      const common = localItems.filter(item => serverIds.has(item.id))

      comparison.push({
        name: n,
        localCount: localItems.length,
        serverCount: serverItems.length,
        onlyLocal: onlyLocal.length,
        onlyServer: onlyServer.length,
        common: common.length,
        localItems: onlyLocal,
        serverItems: onlyServer,
        encrypted,
        serverPreview
      })
    }

    return {
      localData,
      serverData,
      comparison
    }
  }

  Store.prototype.uploadSettingAction = guardTransfer(async (type, automatic) => {
    const { store } = window
    const revision = window.et?.profileRevision
    const options = getUploadOptions(store, type)
    const { token, gistId, proxy, pass, names, syncConfig } = options
    if (!gistId && type !== syncTypes.custom && type !== syncTypes.cloud && type !== syncTypes.webdav) {
      return false
    }
    if (!automatic && !pass) {
      const confirmed = await confirmUnencryptedTransfer({ type })
      if (!confirmed || !equal(options, getUploadOptions(store, type))) return false
    }
    const objs = {}
    for (const n of names) {
      const items = [...store.getItems(n)]
      const order = await getData(`${n}:order`)
      if (order && order.length) {
        items.sort((a, b) => {
          const ai = order.findIndex(r => r === a.id)
          const bi = order.findIndex(r => r === b.id)
          return ai - bi
        })
      }
      objs[`${n}.json`] = {
        content: await encodeSyncData(items, pass, n)
      }
      objs[`${n}.order.json`] = {
        content: 'empty'
      }
    }
    if (syncConfig) {
      objs['userConfig.json'] = {
        content: JSON.stringify(store.getSyncConfig())
      }
    }
    // Reading and encrypting the selected tables is asynchronous. A change to
    // the destination, encryption password, or selection cancels this snapshot.
    if (revision !== window.et?.profileRevision) return automatic ? staleProfile : false
    if (!equal(options, getUploadOptions(store, type)) || (automatic && !autoUploadEnabled(store))) {
      return false
    }
    const now = Date.now()
    const status = {
      lastSyncTime: now,
      electermVersion: packVer,
      deviceName: window.pre.osInfo().find(r => r.k === 'hostname')?.v || 'unknown'
    }

    // Handle WebDAV upload differently
    if (type === syncTypes.webdav) {
      const uploadData = {}
      for (const [key, value] of Object.entries(objs)) {
        uploadData[key] = value.content
      }
      uploadData['electerm-status.json'] = JSON.stringify(status)

      const res = await fetchData(
        type,
        'upload',
        [uploadData],
        token,
        proxy
      )
      if (res && !res.error) {
        store.updateSyncSetting({
          [type + 'LastSyncTime']: now
        })
        store.syncServerStatus[type] = status
        return true
      }
      return false
    }

    const gistData = {
      description: 'sync electerm data',
      files: {
        ...objs,
        'electerm-status.json': {
          content: JSON.stringify(status)
        }
      }
    }
    const uploadWarning = checkCloudPayloadSize(type, gistData)
    const res = await fetchData(
      type,
      'update',
      [gistId, gistData],
      token,
      proxy
    )
    if (res) {
      store.updateSyncSetting({
        [type + 'LastSyncTime']: now
      })
      updateSyncServerStatusFromGist(store, gistData, type)
      const warning = type === syncTypes.cloud && res.storageWarning
        ? storageLimitMessage(res.storageWarning)
        : uploadWarning
      if (warning) {
        // Auto-sync can finish several uploads while the warning is visible.
        message.warning({ key: `sync-limit-${type}`, content: warning })
      }
    }
    return !!res
  })

  Store.prototype.downloadSetting = async function (type, automatic = false) {
    const { store } = window
    return trackTransfer(store.downloadSettingAction(type, automatic)).catch(store.onError)
  }

  Store.prototype.downloadSettingAction = guardTransfer(async (type, automatic) => {
    const { store } = window
    const revision = window.et?.profileRevision
    const token = store.getSyncToken(type)
    const gistId = store.getSyncGistId(type)
    // if (!gistId && type !== syncTypes.cloud && type !== syncTypes.custom) {
    //   await store.createGist(type)
    //   gistId = store.getSyncGistId(type)
    // }
    if (!gistId && type !== syncTypes.custom && type !== syncTypes.cloud && type !== syncTypes.webdav) {
      return
    }
    const pass = store.getSyncPassword(type)

    const webdav = type === syncTypes.webdav
    const gist = await fetchData(
      type,
      webdav ? 'download' : 'getOne',
      webdav ? [] : [gistId],
      token,
      store.getSyncProxy(type)
    )
    if (webdav && !gist?.files) return
    // Validate the whole selection before replacing any local collection.
    // For example, groups can fail validation after bookmarks have decoded.
    const { names, syncConfig } = store.getDataSyncNames()
    const staged = new Map()
    for (const n of names) {
      let str = get(gist, `files["${n}.json"].content`)
      if (!str) {
        if (n === settingMap.bookmarks) {
          throw new Error(webdav
            ? 'No bookmarks found in the WebDAV folder. Upload your bookmarks first.'
            : 'No bookmarks found in the gist. Check the gist ID or upload your bookmarks first.')
        } else {
          continue
        }
      }
      str = await decryptSyncData(str, pass, n)
      const arr = prepareImportedItems(store, n, JSON.parse(str))
      let strOrder = get(gist, `files["${n}.order.json"].content`)
      if (isJSONArray(strOrder)) {
        strOrder = JSON.parse(strOrder)
        arr.sort((a, b) => {
          const ai = strOrder.findIndex(r => r === a.id)
          const bi = strOrder.findIndex(r => r === b.id)
          return ai - bi
        })
      }
      staged.set(n, arr)
    }
    if (revision !== window.et?.profileRevision) {
      if (automatic) return staleProfile
      throw new Error('Local data changed during download. Review the changes and try again.')
    }
    // Suppress the echo only while the watchers apply the downloaded rows.
    // Edits made while waiting for the provider are still local saves.
    store.isSyncDownload = true
    try {
      action(() => {
        for (const [name, rows] of staged) store.setItems(name, rows)
        if (gist) updateSyncServerStatusFromGist(store, gist, type)
      })()
    } finally {
      store.isSyncDownload = false
    }
    if (syncConfig) {
      const userConfig = parseJsonSafe(
        get(gist, 'files["userConfig.json"].content')
      )
      await applyImportedConfig(store, userConfig)
    }

    const up = {
      [type + 'LastSyncTime']: Date.now()
    }
    if (!webdav && type !== syncTypes.custom) {
      Object.assign(up, {
        [type + 'GistId']: gist.id,
        [type + 'Url']: gist.html_url
      })
    }
    if (pass) {
      up[type + 'SyncPassword'] = pass
    }
    store.updateSyncSetting(up)
  })

  // store.syncSetting = async (syncSetting = store.config.syncSetting || {}) => {
  //   let gist = await store.getGist(syncSetting)
  //   if (!gist) {
  //     return
  //   }
  //   gist = gist.data
  //   if (!gist.files['electerm-status.json']) {
  //     return
  //   }
  //   const status = JSON.parse(gist.files['electerm-status.json'].content)
  //   if (status.lastSyncTime > store.lastUpdateTime) {
  //     store.uploadSetting()
  //   } else if (status.lastSyncTime < store.lastUpdateTime) {
  //     store.downloadSetting()
  //   }
  // }

  // store.checkSettingSync = () => {
  //   if (get(store, 'config.syncSetting.autoSync')) {
  //     store.uploadSetting()
  //   }
  // }
  Store.prototype.onChangeEncrypt = function (v) {
    window.store.updateSyncSetting({
      syncEncrypt: v
    })
  }

  Store.prototype.updateLastDataUpdateTime = debounce(function () {
    const { store } = window
    store.lastDataUpdateTime = Date.now()
    update('lastDataUpdateTime', store.lastDataUpdateTime)
  }, 1000)

  Store.prototype.handleExportAllData = async function () {
    if (!await confirmUnencryptedTransfer({ exporting: true })) return false
    const { store } = window
    const objs = {}
    const { names } = store.getDataSyncNames(true)
    for (const n of names) {
      objs[n] = [...store.getItems(n)]
      const order = await getData(`${n}:order`)
      if (order && order.length) {
        objs[n].sort((a, b) => {
          const ai = order.findIndex(r => r === a.id)
          const bi = order.findIndex(r => r === b.id)
          return ai - bi
        })
      }
    }
    objs.config = store.config
    const text = JSON.stringify(objs)
    const name = dayjs().format('YYYY-MM-DD-HH-mm-ss') + '-electerm-all-data.json'
    return download(name, text)
  }

  Store.prototype.importAll = async function (file) {
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile(file.filePath)
    const { store } = window
    const objs = parseJsonSafe(txt, {})
    const { names: allNames } = store.getDataSyncNames(true)
    if (!isBackupFile(store, objs, allNames)) {
      store.onError(new Error('Unsupported backup file: no electerm data or settings could be read from it, nothing was imported'))
      return
    }
    // Backups made before AI configurations had their own table only carry
    // the active configuration in settings. Keep other local configurations.
    const names = allNames.filter(n => n !== settingMap.aiConfigs || n in objs)
    const fixed = {}
    try {
      for (const n of names) {
        fixed[n] = prepareImportedItems(store, n, objs[n] ?? [])
      }
    } catch (err) {
      store.onError(err)
      return
    }
    if (window.et.isWebApp) return replaceData(store, names, fixed, objs.config)
    // Keep automatic transfers out while the backup is being prepared.
    return navigator.locks.request(syncLock, {}, async () => {
      try {
        await replaceData(store, names, fixed, objs.config)
      } finally {
        await window.et.waitForProfileSaves()
      }
    })
  }

  async function replaceData (store, names, fixed, config) {
    // Import replaces data sets, so the store has to end up holding exactly
    // `fixed`. Keep a copy of what it holds now: if the import is cancelled or
    // throws, this goes back, so the store and the watcher snapshots agree
    // again and the watcher restart cannot be mistaken for a mass deletion.
    const backup = new Map(
      names.map(n => [n, copy(store.getItems(n))])
    )
    const { cancelled, error } = await runImportTask({
      title: e('import'),
      batch: 200,
      stopWatchers: names,
      onCommit: window.et.isWebApp
        ? undefined
        : () => applyImportedConfig(store, config, { fromBackup: true, names }),
      // Clearing happens *inside* the task, i.e. while the watchers are
      // stopped, rather than before it. Doing it earlier meant the empty store
      // was already in place while the snapshots still described the full
      // table, so any path that restarted a watcher without the import having
      // finished (cancel, throw) deleted every record on disk.
      steps: [
        {
          label: e('import'),
          weight: 1,
          run: () => {
            action(() => {
              for (const n of names) {
                store.setItems(n, [])
              }
            })()
          }
        },
        // one chunked step per data set (bookmarks, groups, themes, ...),
        // so the progress bar advances per batch instead of per data set
        ...names.map((n) => {
          const arr = fixed[n]
          return {
            label: n,
            items: arr,
            process: (chunk) => {
              store[n].push(...chunk)
            }
          }
        }),
        // the same sweep the bookmarks-only import does: a bookmark the file
        // left without a category reference is invisible in the sidebar tree,
        // which is built from those references
        {
          label: e('bookmarkCategory'),
          weight: 1,
          run: () => {
            action(() => {
              collectUncategorizedBookmarks(store.bookmarks, store.bookmarkGroups)
            })()
          }
        }
      ],
      // The import did not complete: put the store back the way it was so the
      // watcher restart below is a no-op instead of deleting the untouched
      // records. (import-task.js also reseeds each watcher before restarting.)
      onAbort: () => {
        action(() => {
          for (const [n, arr] of backup) {
            store.setItems(n, copy(arr))
          }
          store.bookmarksMap = new Map(store.bookmarks.map(d => [d.id, d]))
        })()
      }
    })
    if (error) store.onError(error)
    if (window.et.isWebApp && !cancelled && !error) {
      await applyImportedConfig(store, config, { fromBackup: true })
    }
  }

  Store.prototype.handleAutoSync = function (v) {
    const { store } = window
    store.updateSyncSetting({
      autoSync: v
    })
  }

  Store.prototype.toggleDataSyncSelected = function (key) {
    const { store } = window
    const {
      dataSyncSelected = 'all'
    } = store.config
    let arr = dataSyncSelected && dataSyncSelected !== 'all'
      ? dataSyncSelected.split(',')
      : Object.keys(syncDataMaps)
    if (arr.includes(key)) {
      arr = arr.filter(d => d !== key)
    } else {
      arr.push(key)
    }
    store.setConfig({
      dataSyncSelected: arr.join(',')
    })
  }
  Store.prototype.getDataSyncNames = function (all) {
    const { store } = window
    const {
      dataSyncSelected = 'all'
    } = store.config
    const syncAll = all || dataSyncSelected === 'all'
    const keys = syncAll
      ? Object.keys(syncDataMaps)
      : dataSyncSelected.split(',')
    const names = keys
      .filter(d => d !== 'settings')
      .flatMap(d => syncDataMaps[d] || [])
    const syncConfig = keys.includes('settings')
    return {
      names,
      syncConfig
    }
  }
  Store.prototype.getSyncConfig = function () {
    const { store } = window
    const configSyncKeys = [
      'keepaliveInterval',
      'rightClickSelectsWord',
      'mouseEventsRequireAlt',
      'rightClickBehavior',
      'tabDoubleClickAction',
      'tabSwitchingOrder',
      'ctrlOrMetaOpenTerminalLink',
      'hotkey',
      'sshReadyTimeout',
      'scrollback',
      'scrollOnEraseInDisplay',
      'fontSize',
      'execWindows',
      'execMac',
      'execLinux',
      'execWindowsArgs',
      'execMacArgs',
      'execLinuxArgs',
      'disableSshHistory',
      'disableTransferHistory',
      'terminalType',
      'keepaliveCountMax',
      'saveTerminalLogToFile',
      'checkUpdateOnStart',
      'cursorBlink',
      'cursorStyle',
      'terminalWordSeparator',
      'confirmBeforeExit',
      'autoRefreshWhenSwitchToSftp',
      'addTimeStampToTermLog',
      'showHiddenFilesOnSftpStart',
      'moveLocalFilesToTrash',
      'sftpFileSizeUnit',
      'terminalInfos',
      'remoteMonitorBarEnabled',
      'remoteMonitorBarItems',
      'filePropsEnabled',
      'hideIP',
      'terminalTimeout',
      'theme',
      'language',
      'copyWhenSelect',
      'customCss',
      'dataSyncSelected',
      'activeAIConfigId',
      'disableDeveloperTool',
      'terminalBackgroundText',
      'terminalBackgroundTextSize',
      'terminalBackgroundTextColor',
      'terminalBackgroundTextFontFamily'
    ]
    return pick(store.config, configSyncKeys)
  }
}
