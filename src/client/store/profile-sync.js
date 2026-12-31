import { action, autoRun } from 'manate'
import { modals, settingMap, settingPasswordsId } from '../common/constants'
import { dbNamesForSync } from '../common/db'
import copy from 'json-deep-copy'
import equal from 'fast-deep-equal'
import { buildInitData } from '../common/init-data'
import { upgradeSshBookmark } from '../common/ssh-auth-fields.js'
import { refsStatic } from '../components/common/ref'
import { shortcutChecks } from '../components/shortcuts/shortcut-utils.js'

// A refresh may race a local edit, a save already on the wire or a paused
// import. Never install that snapshot over the editor's pending changes.
export function observeProfile (store, startup) {
  if (window.et.isWebApp) return
  const states = new Map()
  const shared = new Set([...dbNamesForSync, 'config'])
  const writes = new Set()
  let syncPending = false
  let syncing = false
  function syncWhenReady () {
    if (!syncPending || syncing || window.et.profileBusy()) return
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

  let editing
  let settings
  let saving
  function state (name) {
    if (!states.has(name)) states.set(name, { pending: 0, version: 0 })
    return states.get(name)
  }

  function ready (name, s) {
    // Keep drafts intact until the editor closes.
    if (editing === name || (editing === 'bookmarks' && name === 'bookmarkGroups')) return false
    if (!settings || s.pending || s.paused || s.editors || window.migrating) return false
    if (name === 'config') return equal(settings, store.config)
    // Compare the same JSON representation the watcher persists. Manate
    // proxies and omitted undefined properties differ from a DB snapshot.
    return equal(refsStatic.get('oldState-' + name), copy(store.getItems(name)))
  }

  const applyConfig = action(patch => {
    settings = { ...settings, ...copy(patch) }
    store.setConfig(patch)
  })

  const apply = action((name, data) => {
    if (name === 'config') {
      const patch = {}
      for (const [key, value] of Object.entries(data)) {
        if (!equal(settings[key], value)) patch[key] = value
      }
      applyConfig(patch)
      store.restoreSessionOverride = undefined
      return
    }
    const rows = buildInitData(data, [name])[name]
    const items = name === 'bookmarks' ? rows.map(upgradeSshBookmark) : rows
    // As at startup, compare against the actual rows on disk. An inferred
    // SSH auth type is a local upgrade until the watcher saves it.
    refsStatic.add('oldState-' + name, copy(rows))
    store[name] = items
    if (name === 'bookmarks') store.bookmarksMap = new Map(store.bookmarks.map(d => [d.id, d]))
    if (name === 'autoRunWidgets') store.refreshWidgetInstances()
    store.lastDataUpdateTime = data.lastDataUpdateTime || store.lastDataUpdateTime
  })

  async function refresh (name) {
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
      const data = await window.pre.runGlobalAsync('readProfile', name)
      if (version === s.version && ready(name, s)) {
        apply(name, data)
      } else {
        s.dirty = true
        if (version === s.version && name === 'config') {
          s.restoreVersion = version
          store.restoreSessionOverride = data.restoreSessionOnStart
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
  function onChange (name) {
    if (shared.has(name)) window.et.profileRevision++
    const s = state(name)
    s.version++
    s.dirty = true
    refresh(name)
  }
  if (startup) startup.subscribe(onChange)
  else window.pre.ipcOnEvent('profile-change', (event, name) => onChange(name))

  async function commit (name, change, tables) {
    if (shared.has(name)) window.et.profileRevision++
    const submittedShortcuts = settings?.shortcuts
    const localChange = (tables || dbNamesForSync.includes(name)) && !store.isSyncDownload
    const s = state(name)
    s.version++
    s.pending++
    let write
    try {
      write = tables
        ? window.pre.runGlobalAsync('restoreProfile', tables, change.replace)
        : window.pre.runGlobalAsync('commitProfileChange', name, change)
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
      return change.migrate || changed
    } catch (err) {
      s.dirty = true
      throw err
    } finally {
      writes.delete(write)
      s.pending--
      refresh(name)
      syncWhenReady()
    }
  }

  function saveConfig () {
    const config = store.config
    const patch = {}
    const change = { patch }
    for (const key of Object.keys(config)) {
      if (!equal(config[key], settings[key])) patch[key] = config[key]
    }
    // Shortcut edits affect one binding. An empty map is Reset All.
    if (patch.shortcuts) {
      patch.shortcuts = Object.fromEntries(Object.entries(patch.shortcuts)
        .filter(([name, value]) => value !== settings.shortcuts?.[name]))
      const checks = shortcutChecks(patch.shortcuts)
      if (checks.length) change.shortcutChecks = checks
    }
    // A background timestamp must not upload a stale copy of the other
    // settings. Keep a provider's endpoint and credentials in one edit.
    if (patch.syncSetting) {
      const before = settings.syncSetting || {}
      const after = patch.syncSetting
      const keys = Object.keys({ ...before, ...after })
      const changes = keys.filter(key => !equal(before[key], after[key]))
      const provider = key => !key.endsWith('LastSyncTime') && key.match(/^(github|gitee|custom|cloud|webdav)[A-Z]/)?.[1]
      const providers = new Set(changes.map(provider).filter(Boolean))
      // A blank optional field may never have existed in this window.
      // Replace that provider's complete account, including absent fields.
      if (providers.size) change.syncProviders = [...providers]
      patch.syncSetting = Object.fromEntries(keys
        .filter(key => changes.includes(key) || providers.has(provider(key)))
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
        const tables = {}
        for (const name of names) {
          tables[name] = copy(store.getItems(name))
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
        s.editors = (s.editors || 0) + 1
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
    track (name, watcher) {
      const s = state(name)
      const { stop, start } = watcher
      watcher.stop = () => {
        // An in-flight sync may already be reading the collections that
        // the import will clear and refill before restarting the watcher.
        if (shared.has(name)) window.et.profileRevision++
        s.paused = true
        stop()
      }
      watcher.start = () => {
        // A manual transfer may have started while the data was partial.
        // Invalidate it even if the import was rolled back without a save.
        if (s.paused && shared.has(name)) window.et.profileRevision++
        s.paused = false
        start()
        refresh(name)
        syncWhenReady()
      }
    }
  }
}
