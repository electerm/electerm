/**
 * auto run when data change
 */

import createTitle from '../common/create-title'
import { forgetBellNotify } from '../common/tab-bell'
import { autoRun, runInAction } from 'manate'
import { update, remove, insert, chatHistoryBaseline, dbNamesForWatch, dbNamesForSync } from '../common/db'
import { toItems } from '../common/init-data'
import {
  sftpDefaultSortSettingKey,
  checkedKeysLsKey,
  expandedKeysLsKey,
  resolutionsLsKey,
  startupWorkspaceLsKey,
  localAddrBookmarkLsKey,
  syncServerDataKey
} from '../common/constants'
import * as ls from '../common/safe-local-storage'
import { debounce, isEmpty } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { refsStatic } from '../components/common/ref'
import dataCompare from '../common/data-compare'
import { widgetThemeHost } from '../common/widget-theme.js'
import equal from 'fast-deep-equal'

// Automatic upload sends whole collections. Another window may have changed
// an unrelated bookmark without invalidating the reviewed deletion.
async function bookmarkSnapshotIsCurrent (store) {
  for (const name of ['bookmarks', 'bookmarkGroups']) {
    const rows = await window.pre.runGlobalAsync('dbAction', name, 'find', {})
    if (!Array.isArray(rows) || rows.length !== store[name].length) return false
    const saved = new Map(toItems(rows).map(row => [row.id, row]))
    for (const { id, _id, ...fields } of deepCopy(store[name])) {
      if ((_id && _id !== id) || !Object.keys(fields).length || Object.hasOwn(fields, '_encdata')) return false
      let key = id
      if (typeof id === 'number' && !saved.has(id)) {
        // SQLite binds legacy numeric keys as text. Resolve them through
        // the adapter so an unrelated string ID cannot match by coercion.
        const row = await window.pre.runGlobalAsync('dbAction', name, 'findOne', { _id: id })
        if (!row) return false
        key = row._id
      }
      if (!equal({ id: key, ...fields }, saved.get(key))) return false
      saved.delete(key)
    }
  }
  return true
}

async function notifyDataChange (store, name, reviewedDeletion = false) {
  await store.updateLastDataUpdateTime()
  if (dbNamesForSync.includes(name)) {
    const { autoSync, autoSyncInterval, autoSyncDirection } = store.config.syncSetting || {}
    if (autoSync && autoSyncInterval === 0) {
      if (autoSyncDirection === 'download') {
        if (reviewedDeletion) {
          return 'Automatic download skipped to preserve unreviewed bookmarks. A later sync may restore deleted bookmarks.'
        }
        await store.downloadSettingAll()
      } else {
        if (reviewedDeletion && !await bookmarkSnapshotIsCurrent(store)) {
          return 'Automatic upload skipped because saved bookmarks differ from this window. Reload before syncing.'
        }
        await store.uploadSettingAll()
      }
    }
  }
}

// The main process already committed these rows. Publish once and advance
// both watcher snapshots before they can issue a second, unchecked write.
export async function publishBookmarkDeletion (ids) {
  const { store } = window
  runInAction(() => {
    store.setBookmarks(store.bookmarks.filter(b => !ids.has(b.id)))
    for (const group of store.bookmarkGroups) {
      if (group.bookmarkIds?.some(id => ids.has(id))) {
        group.bookmarkIds = group.bookmarkIds.filter(id => !ids.has(id))
      }
    }
    store.bookmarksMap = new Map(store.bookmarks.map(b => [b.id, b]))
    window.watchbookmarks.reseed()
    window.watchbookmarkGroups.reseed()
  })
  return notifyDataChange(store, 'bookmarks', true)
}

export default store => {
  // Follow the live sessions, including bulk closes, reloads and layout
  // changes. Viewing a tab clears its marks but keeps its notification limit.
  let previousIds = new Set()
  autoRun(() => {
    const ids = new Set()
    for (const { id, batch } of store.tabs) {
      ids.add(id)
      if (store[`activeTabId${batch}`] === id) {
        store.unseenTabIds.delete(id)
        store.ringingTabIds.delete(id)
      }
    }
    for (const id of previousIds) {
      if (ids.has(id)) continue
      clearTimeout(store.tabActivity.get(id)?.timer)
      store.tabActivity.delete(id)
      store.unseenTabIds.delete(id)
      store.ringingTabIds.delete(id)
      forgetBellNotify(id)
    }
    previousIds = ids
  }).start()

  autoRun(() => {
    if (store._config.restoreSessionOnStart) {
      ls.safeSetItemJSON(startupWorkspaceLsKey, store.getCurrentWorkspaceState())
    } else {
      window.localStorage.removeItem(startupWorkspaceLsKey)
    }
  }).start()

  for (const name of dbNamesForWatch) {
    // ai chat history changes on every streaming tick (200ms polls,
    // per-chunk agent updates); debounce to coalesce them into one
    // db write after the stream pauses
    const schedule = name === 'aiChatHistory'
      ? func => debounce(func, 1000)
      : undefined
    window[`watch${name}`] = autoRun(async () => {
      const n = store.getItems(name)
      if (window.migrating) {
        return
      }
      const old = refsStatic.get('oldState-' + name)
      const { updated, added, removed } = dataCompare(
        name === 'aiChatHistory' ? chatHistoryBaseline(old) : old,
        n
      )
      const newOrder = (n || []).map(d => d.id)
      // with large collections (thousands of bookmarks) this autoRun fires
      // often; when neither content nor order changed, skip the deep-copy
      // snapshot and the DB writes entirely
      const orderChanged = !old ||
        old.length !== (n || []).length ||
        old.some((d, i) => d.id !== newOrder[i])
      if (!updated.length && !added.length && !removed.length && !orderChanged) {
        return store[name]
      }
      // Update snapshot immediately before async DB writes to prevent
      // race conditions: a second autoRun firing before the first
      // completes would see stale oldState and re-insert the same items,
      // causing NeDB unique constraint errors.
      refsStatic.add('oldState-' + name, deepCopy(n) || [])
      await Promise.all([
        ...removed.map(item => remove(name, item.id)),
        ...updated.map(item => update(item.id, item, name, false)),
        added.length ? insert(name, added) : Promise.resolve()
      ])
      if (orderChanged) {
        await update(
          `${name}:order`,
          newOrder
        )
      }
      if (name === 'bookmarks') {
        store.bookmarksMap = new Map(
          n.map(d => [d.id, d])
        )
      }
      await notifyDataChange(store, name)
      return store[name]
    }, schedule)
    // Make the current store contents the watcher's baseline, so a later
    // start() diffs against the store rather than a snapshot that no longer
    // describes it. Needed after a rolled-back import: the store has just been
    // restored to its pre-import state, and diffing that against the snapshot
    // taken before the import would be read as "every record was removed".
    window[`watch${name}`].reseed = () => {
      refsStatic.add('oldState-' + name, deepCopy(store.getItems(name)) || [])
    }
    window[`watch${name}`].start()
  }

  autoRun(async () => {
    ls.setItemJSON(resolutionsLsKey, store.resolutions)
    return store.resolutions
  }).start()

  autoRun(() => {
    if (!store.showModal) {
      store.focus()
    } else {
      store.blur()
    }
    return store.showModal
  }).start()

  autoRun(() => {
    if (!isEmpty(store.config)) {
      window.pre.runGlobalAsync('saveUserConfig', store.config)
    }
    return store.config
  }, func => debounce(func, 100)).start()

  // Observe edits, switches and previews. The base theme excludes widget
  // results, so committing a widget result cannot trigger another run.
  let lastTheme
  autoRun(() => {
    const theme = store.getBaseTheme()
    if (!equal(lastTheme, theme)) {
      lastTheme = theme
      widgetThemeHost.setTheme(theme)
    }
  }).start()

  autoRun(() => {
    store.updateLastDataUpdateTime()
    return store.config.theme
  }, func => debounce(func, 100)).start()

  autoRun(() => {
    store.updateTabsStatus()
    return store.transferCount
  }).start()

  autoRun(() => {
    ls.setItemJSON(sftpDefaultSortSettingKey, store.sftpSortSetting)
    return store.sftpSortSetting
  }).start()

  autoRun(() => {
    ls.setItemJSON(expandedKeysLsKey, store.expandedKeys)
    return store.expandedKeys
  }).start()

  autoRun(() => {
    ls.setItemJSON(localAddrBookmarkLsKey, store.addressBookmarksLocal)
    return store.addressBookmarksLocal
  }).start()

  autoRun(() => {
    ls.setItemJSON(checkedKeysLsKey, store.checkedKeys)
    return store.checkedKeys
  }).start()

  autoRun(() => {
    ls.setItemJSON(syncServerDataKey, store.syncServerStatus)
    return store.syncServerStatus
  }).start()

  autoRun(() => {
    store.updateBatchInputSelectedTabIds()
    const tabs = store.getTabs()
    const { activeTabId } = store
    const tab = tabs.find(t => t.id === activeTabId)
    if (tab) {
      const title = createTitle(tab)
      window.pre.runGlobalAsync('setTitle', title)
      window.store.currentLayoutBatch = tab.batch
    }
    // refreshing the info panel on tab switch only concerns the info tab: the
    // right panel can also be showing the AI chat or the cmd history
    if (tab && store.rightPanelVisible && store.rightPanelTab === 'info') {
      window.store.openInfoPanelAction()
    }
    return store.activeTabId
  }).start()
}
