/**
 * sync data to github gist related
 */

import { bindWebdavCredentials } from '../common/webdav-origin'
import { debounce } from 'lodash-es'
import equal from 'fast-deep-equal'
import copy from 'json-deep-copy'
import { action } from '@electerm/manate'
import {
  settingMap, packInfo, syncTypes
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
import { isPlainRecord, upgradeBackupSettings, validBackupSettings } from './backup-settings.ts'
import parseJsonSafe from '../common/parse-json-safe'
import { profileRows } from '../common/init-data.ts'
import { runImportTask } from '../common/import-task'
import { normalizeImportIds, validateImportIds, type ImportRow } from '../common/validate-import-ids.ts'
import { encodeSyncData, decryptSyncData, isJSONArray } from '../common/sync-data-codec'
import syncSettings from './sync-settings.ts'

import type { DataId, Identified } from '../common/bookmark-types'
import type { dbNamesForSync } from '../common/db-names'
import type { SyncResponse } from '../types/common-channel'
import type { SyncType } from '../common/constants/sync'
import type { ClientStore, StoreConfig, SyncSettings } from '../types/platform'
import type { StoreState } from './init-state'

type SyncName = typeof dbNamesForSync[number]
type Config = Partial<StoreConfig>
type ImportSource = { fileContent: string, fileName?: string, filePath?: string } | { fileContent?: undefined, filePath: string }
type Backup = Partial<Record<SyncName, unknown[]>> & { config?: Config }
type SyncFiles = Record<string, { content: string }>
const e = window.translate

// Only an outdated profile snapshot warrants an automatic retry. An ordinary
// failed transfer also returns false and must wait for the next sync trigger.
const staleProfile = Symbol('stale profile')
const syncLock = 'electerm-auto-sync'
const pendingProfileMessage = 'Profile changes are pending. Close open editors or finish importing, then try syncing again.'

type Stale = typeof staleProfile
type TransferResult = boolean | Stale | undefined

function guardTransfer (transfer: (type: SyncType, automatic: boolean) => Promise<TransferResult>) {
  return async (type: SyncType, automatic = false): Promise<TransferResult> => {
    const run = async (): Promise<TransferResult> => {
      if (window.et?.profileBusy?.()) {
        await window.et.waitForProfileSaves?.()
        if (window.et.profileBusy?.()) {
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

function stripLocalConfigKeys (conf: Config) {
  if (!conf || typeof conf !== 'object') return conf
  const safe: Record<string, unknown> = { ...conf }
  for (const k of localConfigKeys) {
    delete safe[k]
  }
  return safe
}

async function applyImportedConfig (
  store: ClientStore,
  config: Config | undefined,
  { fromBackup = false, names }: { fromBackup?: boolean, names?: SyncName[] } = {}
) {
  if (names && !window.et.restoreProfile) throw new Error('Profile restore unavailable')
  if (!config || typeof config !== 'object') {
    if (names) return window.et.restoreProfile?.(names, {})
    return
  }
  const clean = store.importLegacyAIConfig(stripLocalConfigKeys(config))
  // Settings can be synced independently of the AI configuration records.
  if (clean.activeAIConfigId && !store.aiConfigs.some(item => item.id === clean.activeAIConfigId)) {
    delete clean.activeAIConfigId
  }
  // Only a full backup carries provider settings. Enabling auto sync from
  // a backup needs the same confirmation as turning on the switch.
  if (!fromBackup) delete clean.syncSetting
  if (typeof clean.dataSyncSelected !== 'string') delete clean.dataSyncSelected
  const enableAutoSync = clean.syncSetting?.autoSync && !store.config.syncSetting?.autoSync
  if (enableAutoSync) clean.syncSetting = { ...clean.syncSetting, autoSync: false }
  if (names) await window.et.restoreProfile?.(names, clean)
  else store.setConfig(clean)
  if (config.theme) {
    store.setTheme(config.theme)
  }
  if (enableAutoSync) return store.updateSyncSetting({ autoSync: true })
}

function prepareBackupFile (store: ClientStore, data: unknown, names: SyncName[]): data is Backup {
  if (!isPlainRecord(data)) return false
  const supplied = names.filter(name => Object.hasOwn(data, name))
  if (!supplied.every(name => Array.isArray(data[name]))) return false
  if (!Object.hasOwn(data, 'config')) return supplied.length > 0
  const { config } = data
  if (!isPlainRecord(config)) return false
  upgradeBackupSettings(config)
  return validBackupSettings(stripLocalConfigKeys(config), store.aiConfigs, supplied.length > 0)
}

function prepareImportedItems (store: ClientStore, name: SyncName, input: unknown): Identified[] {
  const rows = normalizeImportIds(input, name)
  if (name === settingMap.terminalThemes) return store.fixThemes(rows)
  if (name === settingMap.bookmarks) return fixBookmarks(rows)
  if (name === settingMap.bookmarkGroups) return store.prepareBookmarkGroups(rows)
  return rows
}

function checkCloudPayloadSize (type: SyncType, gistData: unknown) {
  if (type !== syncTypes.cloud && type !== syncTypes.custom) {
    return
  }
  const { kb, level } = checkSyncPayloadSize(gistData)
  if (level === 'over') {
    throw new Error(tooLargeMessage(kb))
  }
  return level === 'warn' ? nearLimitMessage(kb) : undefined
}

function providerToken (type: 'webdav' | 'cloud' | 'custom', token?: string) {
  if (!token && type === 'webdav') throw new Error('Enter the WebDAV credentials for this server before syncing.')
  if (typeof token !== 'string') throw new Error('Missing sync provider configuration')
  return token
}

function downloadData (type: SyncType, gistId?: string, token?: string, proxy?: string) {
  if (type === syncTypes.webdav) {
    return fetch({ action: 'sync', type, func: 'download', args: [], token: providerToken(type, token), proxy })
  }
  if (type === syncTypes.cloud || type === syncTypes.custom) {
    return fetch({ action: 'sync', type, func: 'getOne', args: [gistId], token: providerToken(type, token), proxy })
  }
  if (!gistId) throw new Error('Missing gist ID')
  return fetch({ action: 'sync', type, func: 'getOne', args: [gistId], token, proxy })
}

function updateSyncServerStatusFromGist (store: ClientStore, gist: SyncResponse, type: SyncType) {
  const statusContent = gist?.files?.['electerm-status.json']?.content
  const status = statusContent ? parseJsonSafe(statusContent) : undefined
  store.syncServerStatus[type] = isPlainRecord(status) ? status : undefined
}

function getUploadOptions (store: ClientStore, type: SyncType) {
  return {
    token: store.getSyncToken(type),
    gistId: store.getSyncGistId(type),
    proxy: store.getSyncProxy(type),
    pass: store.getSyncPassword(type),
    ...store.getDataSyncNames()
  }
}

// Never send a status-only replacement or mark an empty transfer successful.
function hasSyncData ({ names, syncConfig }: ReturnType<typeof syncSettings.getDataSyncNames>) {
  return names.length > 0 || syncConfig
}

function autoUploadEnabled (store: ClientStore) {
  const settings = store.config.syncSetting
  return settings?.autoSync && settings.autoSyncDirection !== 'download'
}

// The order list can be much larger than the current page. Build it once
// per table. Match findIndex for duplicate IDs and put missing IDs first.
function applyOrder (items: Identified[], order: readonly unknown[] | undefined) {
  if (!order?.length) return
  const index = new Map<unknown, number>()
  for (let i = order.length - 1; i >= 0; i--) index.set(order[i], i)
  items.sort((a, b) => (index.get(a.id) ?? -1) - (index.get(b.id) ?? -1))
}

async function previewRows (content: string, pass: string | undefined, name: SyncName) {
  let decoded: string
  try {
    decoded = await decryptSyncData(content, pass, name)
  } catch (err) {
    if (isJSONArray(content)) throw err
    // Malformed plaintext can also reach this branch. Never display its bytes.
    return { serverItems: [], encrypted: true }
  }

  // Keep decoded values out of the UI and JSON parser errors.
  let serverItems: unknown
  try {
    serverItems = JSON.parse(decoded)
  } catch {
    throw new Error(`Invalid remote data for ${name}`)
  }
  validateImportIds(serverItems, name)
  return { serverItems, encrypted: false }
}

async function replaceData (store: ClientStore, names: SyncName[], fixed: Map<SyncName, Identified[]>, config?: Config) {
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
        const arr = fixed.get(n) ?? []
        return {
          label: n,
          items: arr,
          process: (chunk: Identified[]) => {
            const table: (string | Identified)[] = store[n]
            table.push(...chunk)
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
            collectUncategorizedBookmarks(store.bookmarks, profileRows(store, 'bookmarkGroups'))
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

export default function createSyncMethods () {
  let pendingAutoSyncEnable: ReturnType<typeof confirmUnencryptedTransfer>
  const pendingTransfers = new Set<Promise<unknown>>()

  async function trackTransfer<T> (transfer: Promise<T>) {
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

  const updateLastDataUpdateTime: () => void = debounce(function () {
    const { store } = window
    store.lastDataUpdateTime = Date.now()
    update('lastDataUpdateTime', store.lastDataUpdateTime)
  }, 1000)

  return {
    ...syncSettings,

    async updateSyncSetting (data: SyncSettings, enteredWebdavOrigin?: string) {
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
    },

    async testSyncToken (type: SyncType, _gistId?: string): Promise<unknown> {
      const { store } = window
      store.isSyncingSetting = true
      try {
        const token = store.getSyncToken(type)
        const proxy = store.getSyncProxy(type)
        return type === syncTypes.github || type === syncTypes.gitee
          ? await fetch({ action: 'sync', type, func: 'test', args: [], token, proxy })
          : await fetch({ action: 'sync', type, func: 'test', args: [], token: providerToken(type, token), proxy })
      } catch (error) {
        console.error(error)
        return error
      } finally {
        store.isSyncingSetting = false
      }
    },

    // A Web Lock is shared by the desktop windows on the app origin and
    // released automatically when its document closes, even during a sync.
    async runAutoSync (interval: number): Promise<boolean | undefined> {
      const { store } = window
      if (store.autoSyncReady === false || window.onSyncAll) return
      // A local edit may have invalidated an in-flight manual transfer.
      // Wait for it to release the provider before uploading the latest rows.
      while (pendingTransfers.size) await Promise.allSettled(pendingTransfers)
      const run = async () => {
        const { autoSync, autoSyncInterval, autoSyncDirection } = store.config.syncSetting || {}
        if (!autoSync || autoSyncInterval !== interval || window.onSyncAll) return
        if (window.et.profileBusy?.()) return false
        if (!hasSyncData(store.getDataSyncNames())) return
        const result = autoSyncDirection === 'download'
          ? await store.downloadSettingAll()
          : await store.uploadSettingAll()
        return result !== staleProfile
      }
      if (window.et.isWebApp) return run()
      return navigator.locks.request(syncLock, { ifAvailable: !!interval }, async lock => {
        if (!lock) return
        if (window.et.profileBusy?.()) return false
        if (interval && !await window.pre.runGlobalAsync('autoSyncDue', interval)) return
        const started = await run()
        // A busy or closed renderer must not consume an entire interval.
        if (interval && started) await window.pre.runGlobalAsync('recordAutoSync')
        return started
      })
    },

    async uploadSettingAll (): Promise<Stale | undefined> {
      const { store, onSyncAll } = window
      if (store.autoSyncReady === false) {
        return
      }
      if (onSyncAll) {
        return
      }
      window.onSyncAll = true
      try {
        for (const type of Object.keys(syncTypes) as SyncType[]) {
          if (!autoUploadEnabled(store)) break
          const destination = type === syncTypes.webdav
            ? store.config.syncSetting?.webdavServerUrl
            : store.getSyncGistId(type)
          if (destination && await store.uploadSetting(type, true) === staleProfile) return staleProfile
        }
      } finally {
        window.onSyncAll = false
      }
      return undefined
    },

    async downloadSettingAll (): Promise<Stale | undefined> {
      const { store, onSyncAll } = window
      if (store.autoSyncReady === false) {
        return
      }
      if (onSyncAll) {
        return
      }
      window.onSyncAll = true
      try {
        for (const type of Object.keys(syncTypes) as SyncType[]) {
          const destination = type === syncTypes.webdav
            ? store.config.syncSetting?.webdavServerUrl
            : store.getSyncGistId(type)
          if (destination && await store.downloadSetting(type, true) === staleProfile) return staleProfile
        }
      } finally {
        window.onSyncAll = false
      }
      return undefined
    },

    async uploadSetting (type: SyncType, automatic = false): Promise<TransferResult> {
      if (window[`${type}IsSyncing`]) {
        return false
      }
      window[`${type}IsSyncing`] = true
      const { store } = window
      store.isSyncUpload = true
      try {
        return await trackTransfer(store.uploadSettingAction(type, automatic))
      } catch (err) {
        store.onError(err)
        return false
      } finally {
        window[`${type}IsSyncing`] = false
        store.isSyncUpload = false
      }
    },

    async previewServerData (type: SyncType): Promise<SyncResponse> {
      const { store } = window
      const token = store.getSyncToken(type)
      const gistId = store.getSyncGistId(type)

      const webdav = type === syncTypes.webdav
      const gist = await downloadData(type, gistId, token, store.getSyncProxy(type))
      if (!webdav || gist?.files) updateSyncServerStatusFromGist(store, gist, type)
      return gist
    },

    async previewServerDataWithCompare (type: SyncType) {
      const { store } = window
      const pass = store.getSyncPassword(type)
      const { names } = store.getDataSyncNames()
      const files = (await store.previewServerData(type))?.files || {}
      // WebDAV can return an empty file map when every read failed. Never
      // suggest writing over a destination without a readable snapshot.
      if (names.length && !names.some(name => files[`${name}.json`]?.content)) {
        throw new Error('No remote data available for comparison')
      }

      // Compare data
      const comparison = []
      const localData: Partial<Record<SyncName, Identified[]>> = {}
      const serverData: Partial<Record<SyncName, ImportRow[]>> = {}

      for (const n of names) {
        // Get local data
        const localItems = profileRows(store, n)
        localData[n] = localItems

        // Get server data
        const content = files[`${n}.json`]?.content
        // A missing file can also mean a failed read. Only an explicit
        // empty array is evidence that there are no remote rows.
        if (!content) {
          comparison.push({ name: n, localCount: localItems.length, serverCount: null })
          continue
        }
        const { serverItems, encrypted } = await previewRows(content, pass, n)
        serverData[n] = serverItems

        const localIds = new Set(localItems.map(item => item.id))
        // Match normalizeImportIds without copying rows or assigning new IDs.
        const serverIds = new Set<DataId>()
        const onlyServer: ImportRow[] = []
        for (const item of serverItems) {
          const id = item.id || item._id
          if (id) {
            if (serverIds.has(id)) throw new Error(`Duplicate ${n} ID`)
            serverIds.add(id)
            if (localIds.has(id)) continue
          }
          onlyServer.push(item)
        }
        const onlyLocal = localItems.filter(item => !serverIds.has(item.id))

        comparison.push({
          name: n,
          localCount: localItems.length,
          serverCount: serverItems.length,
          onlyLocal: onlyLocal.length,
          onlyServer: onlyServer.length,
          common: localItems.length - onlyLocal.length,
          localItems: onlyLocal,
          serverItems: onlyServer,
          encrypted
        })
      }

      return {
        localData,
        serverData,
        comparison
      }
    },

    uploadSettingAction: guardTransfer(async (type, automatic): Promise<TransferResult> => {
      const { store } = window
      const revision = window.et?.profileRevision
      const options = getUploadOptions(store, type)
      if (!hasSyncData(options)) return false
      const { token, gistId, proxy, pass, names, syncConfig } = options
      if (!gistId && type !== syncTypes.custom && type !== syncTypes.cloud && type !== syncTypes.webdav) {
        return false
      }
      if (!automatic && !pass) {
        const confirmed = await confirmUnencryptedTransfer({ type })
        if (!confirmed || !equal(options, getUploadOptions(store, type))) return false
      }
      const objs: SyncFiles = {}
      for (const n of names) {
        const items = [...profileRows(store, n)]
        applyOrder(items, await getData(`${n}:order`))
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
        const uploadData: Record<string, string> = {}
        for (const [key, value] of Object.entries(objs)) {
          uploadData[key] = value.content
        }
        uploadData['electerm-status.json'] = JSON.stringify(status)

        const res = await fetch({ action: 'sync', type, func: 'upload', args: [uploadData], token: providerToken(type, token), proxy })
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
      const res = type === syncTypes.custom || type === syncTypes.cloud
        ? await fetch({ action: 'sync', type, func: 'update', args: [gistId, gistData], token: providerToken(type, token), proxy })
        : await fetch({ action: 'sync', type, func: 'update', args: [gistId!, gistData], token, proxy })
      if (res) {
        store.updateSyncSetting({
          [type + 'LastSyncTime']: now
        })
        updateSyncServerStatusFromGist(store, gistData, type)
        const warning = type === syncTypes.cloud && res !== 'ok' && res.storageWarning
          ? storageLimitMessage(res.storageWarning)
          : uploadWarning
        if (warning) {
          // Auto-sync can finish several uploads while the warning is visible.
          message.warning({ key: `sync-limit-${type}`, content: warning })
        }
      }
      return !!res
    }),

    async downloadSetting (type: SyncType, automatic = false): Promise<TransferResult | void> {
      const { store } = window
      return trackTransfer(store.downloadSettingAction(type, automatic)).catch(store.onError)
    },

    downloadSettingAction: guardTransfer(async (type, automatic): Promise<TransferResult> => {
      const { store } = window
      const revision = window.et?.profileRevision
      const { dataSyncSelected } = store.config
      const selection = store.getDataSyncNames()
      const stale = () => revision !== window.et?.profileRevision || dataSyncSelected !== store.config.dataSyncSelected
      const cancelStaleDownload = (): Stale => {
        if (automatic) return staleProfile
        throw new Error('Local data changed during download. Review the changes and try again.')
      }
      if (!hasSyncData(selection)) return false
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
      const gist = await downloadData(type, gistId, token, store.getSyncProxy(type))
      if (stale()) return cancelStaleDownload()
      if (webdav && !gist?.files) return
      // Validate the whole selection before replacing any local collection.
      // For example, groups can fail validation after bookmarks have decoded.
      const { names, syncConfig } = selection
      const staged = new Map<SyncName, Identified[]>()
      for (const n of names) {
        let str = gist?.files?.[`${n}.json`]?.content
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
        const strOrder = gist?.files?.[`${n}.order.json`]?.content
        if (strOrder && isJSONArray(strOrder)) {
          const order: unknown = JSON.parse(strOrder)
          if (Array.isArray(order)) applyOrder(arr, order)
        }
        staged.set(n, arr)
      }
      if (stale()) return cancelStaleDownload()
      // Suppress the echo only while the watchers apply the downloaded rows.
      // Edits made while waiting for the provider are still local saves.
      store.isSyncDownload = true
      try {
        action(() => {
          for (const [name, rows] of staged) store.setItems(name, rows as StoreState[SyncName])
          if (gist) updateSyncServerStatusFromGist(store, gist, type)
        })()
      } finally {
        store.isSyncDownload = false
      }
      if (syncConfig) {
        const userConfig = parseJsonSafe(
          gist?.files?.['userConfig.json']?.content
        )
        if (isPlainRecord(userConfig)) await applyImportedConfig(store, userConfig)
      }

      const up: SyncSettings = {
        [type + 'LastSyncTime']: Date.now()
      }
      if (!webdav && type !== syncTypes.custom) {
        Object.assign(up, {
          [type + 'GistId']: gist.id,
          [type + 'Url']: gist.html_url
        })
      }
      if (pass) {
        up[`${type}SyncPassword`] = pass
      }
      store.updateSyncSetting(up)
      return undefined
    }),

    updateLastDataUpdateTime,

    async handleExportAllData () {
      if (!await confirmUnencryptedTransfer({ exporting: true })) return false
      const { store } = window
      const objs: Partial<Record<SyncName, Identified[]>> & { config?: Config } = {}
      const { names } = store.getDataSyncNames(true)
      for (const n of names) {
        const items = [...profileRows(store, n)]
        applyOrder(items, await getData(`${n}:order`))
        objs[n] = items
      }
      objs.config = store.config
      const text = JSON.stringify(objs)
      const name = dayjs().format('YYYY-MM-DD-HH-mm-ss') + '-electerm-all-data.json'
      return download(name, text)
    },

    async importAll (file: ImportSource) {
      if (file.fileContent === undefined && !window.fs.readFile) throw new Error('File access unavailable')
      const txt = file.fileContent !== undefined
        ? file.fileContent
        : await window.fs.readFile?.(file.filePath)
      const { store } = window
      const objs = parseJsonSafe(txt, {})
      const { names: allNames } = store.getDataSyncNames(true)
      if (!prepareBackupFile(store, objs, allNames)) {
        store.onError(new Error('Unsupported backup file: no electerm data or settings could be read from it, nothing was imported'))
        return
      }
      // Backups made before AI configurations had their own table only carry
      // the active configuration in settings. Keep other local configurations.
      const names = allNames.filter(n => n !== settingMap.aiConfigs || n in objs)
      const fixed = new Map<SyncName, Identified[]>()
      try {
        for (const n of names) {
          fixed.set(n, prepareImportedItems(store, n, objs[n] ?? []))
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
          await window.et.waitForProfileSaves?.()
        }
      })
    }
  }
}
