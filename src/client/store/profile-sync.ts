import { action as manateAction, autoRun, type writeEmitter } from 'manate'
import { modals, settingMap, settingPasswordsId } from '../common/constants'
import { dbNamesForSync } from '../common/db'
import copy from 'json-deep-copy'
import equal from 'fast-deep-equal'
import { buildInitData } from '../common/init-data'
import { upgradeSshBookmark } from '../common/ssh-auth-fields.ts'
import { refsStatic } from '../components/common/ref'
import { shortcutChecks } from '../components/shortcuts/shortcut-utils.js'
import type { Identified } from '../common/bookmark-types'
import type { DbName, SettingName } from '../common/db-names'
import type { SyncType } from '../common/constants/sync'
import type { StartupTables } from '../types/database'
import type { ClientStore, StoreConfig } from '../types/platform'
import type { ProfileCommit, ProfileConfigChange, ProfileName, ProfileRead, ProfileResult, ProfileTables } from '../types/profile-sync'
import type { StoreState } from './init-state'

const action: typeof writeEmitter.action = manateAction

interface RefreshState {
  pending: number
  version: number
  editors: number
  restoreVersion?: number
  dirty?: boolean
  paused?: boolean
  reading?: boolean
}

type Config = Partial<StoreConfig>
type Restore = [name: 'config', change: { replace: Config }, tables: ProfileTables]

// The serialized bookmarkGroups placeholder is gone by the time the
// watchers start. Keep the live arrays so Manate can track edits in place.
export function profileRows<K extends DbName> (store: ClientStore, name: K) {
  return store.getItems(name) as Extract<StoreState[K][number], Identified>[]
}

function configPatch<T extends Config> (before: T, after: T) {
  const patch: Partial<T> = {}
  for (const key in after) {
    if (Object.hasOwn(after, key) && !equal(before[key], after[key])) patch[key] = after[key]
  }
  return patch
}

function installTable<K extends DbName> (store: StoreState, name: K, data: StartupTables) {
  const rows = buildInitData(data, [name])?.[name]
  if (!rows) throw new Error('Missing profile data for ' + name)
  const items = name === 'bookmarks' ? rows.map(upgradeSshBookmark) : rows
  // As at startup, compare against the actual rows on disk. An inferred
  // SSH auth type is a local upgrade until the watcher saves it.
  refsStatic.add('oldState-' + name, copy(rows))
  // The host returned this collection's rows, with _id decoded to id.
  store[name] = items as StoreState[K]
}

// A refresh may race a local edit, a save already on the wire or a paused
// import. Never install that snapshot over the editor's pending changes.
export function observeProfile (store: ClientStore) {
  if (window.et.isWebApp) return
  const states = new Map<ProfileName, RefreshState>()
  const shared = new Set<ProfileName>([...dbNamesForSync, 'config'])
  const writes = new Set<Promise<ProfileResult>>()
  let syncPending = false
  let syncing = false
  function syncWhenReady () {
    if (!syncPending || syncing || window.et.profileBusy?.()) return
    syncing = true
    syncPending = false
    store.runAutoSync(0).then(started => {
      // A peer edit can invalidate the snapshot while waiting for the Web
      // Lock or preparing an upload. Retry once the refresh has finished.
      if (started === false) syncPending = true
    }).catch(store.onError).finally(() => {
      syncing = false
      syncWhenReady()
    })
  }

  let editing: SettingName | 'config' | null
  let settings: Config | undefined
  let saving: Promise<boolean> | undefined
  function state (name: ProfileName) {
    let s = states.get(name)
    if (!s) {
      s = { pending: 0, version: 0, editors: 0 }
      states.set(name, s)
    }
    return s
  }

  function revise (name: ProfileName) {
    if (shared.has(name)) window.et.profileRevision = (window.et.profileRevision ?? 0) + 1
  }

  function ready (name: ProfileName, s: RefreshState) {
    // Keep drafts intact until the editor closes.
    if (editing === name || (editing === 'bookmarks' && name === 'bookmarkGroups')) return false
    if (!settings || s.pending || s.paused || s.editors || window.migrating) return false
    if (name === 'config') return equal(settings, store.config)
    // Compare the same JSON representation the watcher persists. Manate
    // proxies and omitted undefined properties differ from a DB snapshot.
    return equal(refsStatic.get('oldState-' + name), copy(store.getItems(name)))
  }

  const applyConfig = action((patch: Config) => {
    settings = { ...settings, ...copy(patch) }
    store.setConfig(patch)
  })

  const apply = action(([name, data]: ProfileRead) => {
    if (name === 'config') {
      applyConfig(configPatch(settings || {}, data))
      store.restoreSessionOverride = undefined
      return
    }
    installTable(store, name, data)
    if (name === 'bookmarks') store.bookmarksMap = new Map(store.bookmarks.map(d => [d.id, d]))
    if (name === 'autoRunWidgets') store.refreshWidgetInstances()
    store.lastDataUpdateTime = data.lastDataUpdateTime || store.lastDataUpdateTime
  })

  async function refresh (name: ProfileName) {
    const s = state(name)
    if (!s.dirty || s.reading) return
    // The workspace must follow the committed restore preference even if
    // an open editor needs to keep its original settings until it closes.
    const readRestore = name === 'config' && settings && !s.pending && !s.paused &&
      !window.migrating && s.restoreVersion !== s.version
    if (!ready(name, s) && !readRestore) return
    const version = s.version
    let failed = false
    s.reading = true
    s.dirty = false
    try {
      // readProfile returns shared settings for config and a startup
      // payload for every collection. Keep the request and reply paired.
      const snapshot = [name, await window.pre.runGlobalAsync('readProfile', name)] as ProfileRead
      if (version === s.version && ready(name, s)) {
        apply(snapshot)
      } else {
        s.dirty = true
        if (version === s.version && snapshot[0] === 'config') {
          s.restoreVersion = version
          store.restoreSessionOverride = snapshot[1].restoreSessionOnStart
        }
      }
    } catch (err) {
      failed = true
      store.onError(err)
    } finally {
      s.reading = false
      // A newer notification can start a fresh read now. Otherwise leave a
      // failed snapshot dirty until the next refresh trigger, without spinning.
      if (s.dirty) refresh(name)
      else if (failed) s.dirty = true
      syncWhenReady()
    }
  }

  // Listen before the first startup table is read. Changes arriving while
  // the app is loading are collected until the watchers have their baselines.
  window.et.profileRevision = 0
  window.pre.ipcOnEvent('profile-change', (event, name) => {
    revise(name)
    const s = state(name)
    s.version++
    s.dirty = true
    refresh(name)
  })

  async function commit (...args: ProfileCommit | Restore) {
    const [name, change, tables] = args
    revise(name)
    const submittedShortcuts = settings?.shortcuts
    const localChange = (tables || (name !== 'config' && shared.has(name))) && !store.isSyncDownload
    const s = state(name)
    s.version++
    s.pending++
    let write: Promise<ProfileResult> | undefined
    try {
      write = args.length === 3
        ? window.pre.runGlobalAsync('restoreProfile', args[2], args[1].replace)
        : window.pre.runGlobalAsync('commitProfileChange', ...args)
      if (shared.has(name)) writes.add(write)
      const { changed, refresh: needsRefresh, shortcutConflict } = await write
      if (needsRefresh) s.dirty = true
      if (shortcutConflict) {
        if (equal(submittedShortcuts, store.config.shortcuts)) applyConfig({ shortcuts: shortcutConflict })
        store.onError(new Error(window.translate('shortcutAlreadyExists')))
      }
      // Mark the request before releasing this save. The last related
      // watcher to finish drains a single request for the whole edit.
      if (localChange && changed) {
        const sync = store.config.syncSetting
        if (sync?.autoSync && sync.autoSyncInterval === 0) syncPending = true
      }
      return ('migrate' in change && change.migrate) || changed
    } catch (err) {
      s.dirty = true
      throw err
    } finally {
      if (write) writes.delete(write)
      s.pending--
      refresh(name)
      syncWhenReady()
    }
  }

  function saveConfig () {
    if (!settings) return
    const config = store.config
    const patch = configPatch(settings, config)
    const change: ProfileConfigChange = { patch }
    // Shortcut edits affect one binding. An empty map is Reset All.
    if (patch.shortcuts) {
      const previous = settings.shortcuts
      patch.shortcuts = Object.fromEntries(Object.entries(patch.shortcuts)
        .filter(([name, value]) => value !== previous?.[name]))
      const checks = shortcutChecks(patch.shortcuts)
      if (checks.length) change.shortcutChecks = checks
    }
    // A background timestamp must not upload a stale copy of the other
    // settings. Keep a provider's endpoint and credentials in one edit.
    if (patch.syncSetting) {
      const before = settings.syncSetting || {}
      const after = patch.syncSetting
      const keys = Object.keys({ ...before, ...after }) as (keyof typeof after)[]
      const changes = keys.filter(key => !equal(before[key], after[key]))
      const provider = (key: string) => {
        if (!key.endsWith('LastSyncTime')) return key.match(/^(github|gitee|custom|cloud|webdav)[A-Z]/)?.[1] as SyncType | undefined
      }
      const providers = new Set(changes.map(provider).filter(type => type !== undefined))
      // A blank optional field may never have existed in this window.
      // Replace that provider's complete account, including absent fields.
      if (providers.size) change.syncProviders = [...providers]
      patch.syncSetting = Object.fromEntries(keys
        .filter(key => {
          const type = provider(key)
          return changes.includes(key) || (type && providers.has(type))
        })
        .map(key => [key, after[key]]))
    }
    settings = config
    if (Object.keys(patch).length) {
      saving = commit('config', change)
    } else {
      refresh('config')
    }
    return saving
  }

  return {
    commit,
    refresh,
    saveConfig,
    start () {
      settings = store.config
      window.et.flushConfig = saveConfig
      window.et.restoreProfile = (names, patch) => {
        // Commit the complete backup before restarting the paused watchers.
        // Their next diff should include only edits made after this snapshot.
        const tables: ProfileTables = {}
        for (const name of names) {
          tables[name] = copy(profileRows(store, name))
          refsStatic.add('oldState-' + name, tables[name])
        }
        store.bookmarksMap = new Map(store.bookmarks.map(d => [d.id, d]))
        applyConfig(patch)
        saving = commit('config', { replace: patch }, tables)
        saving.then(changed => {
          if (changed) store.updateLastDataUpdateTime()
        }, () => {
          for (const name of names) state(name).dirty = true
        })
        return saving
      }
      // Embedded editors can open on top of an unrelated settings page.
      window.et.deferProfileRefresh = name => {
        const s = state(name)
        s.editors++
        return () => {
          s.editors--
          refresh(name)
        }
      }
      window.et.profileBusy = () => [...states].some(([name, s]) =>
        shared.has(name) && (s.dirty || s.reading || s.pending || s.paused))
      // A transfer immediately after Save can wait for the write. An open
      // editor may defer a peer refresh indefinitely, so never wait on it.
      window.et.waitForProfileSaves = async () => {
        // A failed collection must not release an import's lock while
        // another collection is still being saved.
        const results = await Promise.allSettled(writes)
        const failure = results.find(result => result.status === 'rejected')
        if (failure) throw failure.reason
      }
      autoRun(() => {
        editing = store.showModal === modals.setting ? store.settingTab : null
        // A new profile has no saved row to protect. Keep the list current
        // so the form can choose the next short ID without reserving one.
        if (editing === settingMap.profiles && !store.settingItem?.id) editing = null
        if (editing === settingMap.setting) {
          // The bulk password editor writes bookmarks from the account
          // list it displayed, even though it lives under Preferences.
          editing = store.settingItem.id === settingPasswordsId ? settingMap.bookmarks : 'config'
        }
        for (const name of states.keys()) refresh(name)
      }).start()
    },
    track (name: DbName, watcher: { start(): void, stop(): void }) {
      const s = state(name)
      const { stop, start } = watcher
      watcher.stop = () => {
        // An in-flight sync may already be reading the collections that
        // the import will clear and refill before restarting the watcher.
        revise(name)
        s.paused = true
        stop()
      }
      watcher.start = () => {
        // A manual transfer may have started while the data was partial.
        // Invalidate it even if the import was rolled back without a save.
        if (s.paused) revise(name)
        s.paused = false
        start()
        refresh(name)
        syncWhenReady()
      }
    }
  }
}
