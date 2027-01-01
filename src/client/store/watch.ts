/**
 * auto run when data change
 */

import createTitle from '../common/create-title'
import { forgetBellNotify } from '../common/tab-bell'
import { autoRun } from '@electerm/manate'
import { update, remove, insert, chatHistoryBaseline, dbNamesForWatch, dbNamesForSync } from '../common/db'
import {
  sftpDefaultSortSettingKey,
  startupWorkspaceLsKey,
  checkedKeysLsKey,
  expandedKeysLsKey,
  resolutionsLsKey,
  localAddrBookmarkLsKey,
  syncServerDataKey
} from '../common/constants/storage.ts'
import * as ls from '../common/safe-local-storage'
import { debounce, isEmpty } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { refsStatic } from '../components/common/ref'
import dataCompare from '../common/data-compare'
import { widgetThemeHost } from '../common/widget-theme.ts'
import * as appWindow from '../services/window.ts'
import equal from 'fast-deep-equal'
import { profileRows, type observeProfile } from './profile-sync.ts'
import type { Identified } from '../common/bookmark-types'
import type { DbName } from '../common/db-names'
import type { ClientStore } from './store'

export default (store: ClientStore, profile?: ReturnType<typeof observeProfile>) => {
  profile?.start()
  // Follow the live sessions, including bulk closes, reloads and layout
  // changes. Viewing a tab clears its marks but keeps its notification limit.
  let previousIds = new Set<string>()
  autoRun(() => {
    const ids = new Set<string>()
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
    if (store.restoreSessionOverride ?? store._config.restoreSessionOnStart) {
      ls.safeSetItemJSON(startupWorkspaceLsKey, store.getCurrentWorkspaceState())
    } else {
      ls.removeItem(startupWorkspaceLsKey)
    }
  }).start()

  const names: DbName[] = profile ? [...dbNamesForWatch, 'addressBookmarksLocal'] : dbNamesForWatch
  const syncNames: readonly DbName[] = dbNamesForSync
  for (const name of names) {
    // ai chat history changes on every streaming tick (200ms polls,
    // per-chunk agent updates); debounce to coalesce them into one
    // db write after the stream pauses
    const schedule: Parameters<typeof autoRun>[1] = name === 'aiChatHistory'
      ? func => debounce(func, 1000)
      : undefined
    const watcher: NonNullable<typeof window[`watch${DbName}`]> = autoRun(async () => {
      const bookmarks = name === 'bookmarks' ? profileRows(store, name) : undefined
      const n = bookmarks ?? profileRows(store, name)
      if (window.migrating) {
        return
      }
      const old: readonly Identified[] | undefined = refsStatic.get(`oldState-${name}`)
      const baseline = name === 'aiChatHistory' ? chatHistoryBaseline(old) : old
      // Explicit replacements are complete rows, even for an identical
      // local copy. Keep diffing unlisted bookmarks normally.
      const overwriteIds = profile && watcher.overwriteIds
      const { updated, added, removed } = dataCompare(overwriteIds
        ? baseline?.filter(item => !overwriteIds.has(item.id))
        : baseline, n)
      const newOrder = (n || []).map(d => d.id)
      // with large collections (thousands of bookmarks) this autoRun fires
      // often; when neither content nor order changed, skip the deep-copy
      // snapshot and the DB writes entirely
      const orderChanged = !old ||
        old.length !== (n || []).length ||
        old.some((d, i) => d.id !== newOrder[i])
      if (!updated.length && !added.length && !removed.length && !orderChanged) {
        profile?.refresh(name)
        return store[name]
      }
      // Update snapshot immediately before async DB writes to prevent
      // race conditions: a second autoRun firing before the first
      // completes would see stale oldState and re-insert the same items,
      // causing NeDB unique constraint errors.
      const rows = deepCopy(n) || []
      refsStatic.add(`oldState-${name}`, rows)
      if (bookmarks) {
        store.bookmarksMap = new Map(bookmarks.map(d => [d.id, d]))
      }
      if (profile) {
        const previous = new Map(baseline?.map(item => [item.id, item]))
        const saved = await profile.commit(name, {
          added,
          removed,
          skipExisting: watcher.skipExisting,
          overwrite: !!overwriteIds || store.isSyncDownload,
          // dataCompare only reports updates for IDs found in the baseline.
          updates: updated.map(item => [previous.get(item.id)!, item]),
          order: orderChanged ? { before: old?.map(d => d.id) ?? [], after: newOrder } : null
        }).catch(store.onError)
        if (!saved) return
      } else {
        await Promise.all([
          ...removed.map(item => remove(name, item.id)),
          ...updated.map(item => update(item.id, item, name, false)),
          added.length ? insert(name, added) : Promise.resolve()
        ])
        if (orderChanged) await update(`${name}:order`, newOrder)
      }
      await store.updateLastDataUpdateTime()
      if (!profile && syncNames.includes(name)) {
        const { autoSync, autoSyncInterval } = store.config.syncSetting || {}
        if (autoSync && autoSyncInterval === 0) {
          await store.runAutoSync(0)
        }
      }
      return store[name]
    }, schedule)
    // Make the current store contents the watcher's baseline, so a later
    // start() diffs against the store rather than a snapshot that no longer
    // describes it. Needed after a rolled-back import: the store has just been
    // restored to its pre-import state, and diffing that against the snapshot
    // taken before the import would be read as "every record was removed".
    watcher.reseed = () => {
      refsStatic.add(`oldState-${name}`, deepCopy(profileRows(store, name)) || [])
    }
    window[`watch${name}`] = watcher
    profile?.track(name, watcher)
    watcher.start()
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
    if (profile) {
      profile.saveConfig()?.catch(store.onError)
    } else if (!isEmpty(store.config)) {
      window.pre.runGlobalAsync('saveUserConfig', store.config)
    }
    return store.config
  }, profile ? undefined : func => debounce(func, 100)).start()

  // Observe edits, switches and previews. The base theme excludes widget
  // results, so committing a widget result cannot trigger another run.
  let lastTheme: ReturnType<ClientStore['getBaseTheme']> | undefined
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

  if (!profile) {
    autoRun(() => {
      ls.setItemJSON(localAddrBookmarkLsKey, store.addressBookmarksLocal)
      return store.addressBookmarksLocal
    }).start()
  }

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
      appWindow.setTitle(title)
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
