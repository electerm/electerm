/**
 * common db op
 */

import deepCopy from 'json-deep-copy'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import { settingMap } from '../common/constants/settings.ts'
import settingList from '../common/setting-list.ts'
import getInitItem from '../common/init-setting-item.ts'
import { normalizeIcon } from '../common/icon-value.ts'
import { upgradeSshBookmark } from '../common/ssh-auth-fields.ts'
import type { Bookmark, StoredBookmarkGroup, StoreState } from './init-state'
import type { DbName, SettingName } from '../common/db-names'
import type { DataId, Identified } from '../common/bookmark-types'

type Collection = DbName | Exclude<SettingName, 'setting'>
type Tables = Pick<StoreState, Collection> & { setting: ReturnType<typeof settingList> }
type Row<K extends Collection> = Extract<Tables[K][number], object>
type Item = Tables[Collection][number]

const action: typeof writeEmitter.action = manateAction

function hasIcon (obj: object): obj is { icon: unknown } {
  return Object.hasOwn(obj, 'icon')
}

// Bookmarks and bookmark groups can arrive from the form, a synced file or an
// MCP/AI caller. Only the three shapes renderer/icon-value.ts understands are
// kept, everything else is dropped here instead of being synced around.
function normalizeItemIcon<T extends object> (obj: T) {
  if (obj && hasIcon(obj)) {
    obj.icon = normalizeIcon(obj.icon)
  }
  return obj
}

// Keep the concrete theme result visible when passing the store to uiThemes.
interface SidebarList {
  <K extends SettingName>(type: K): Tables[K]
  (type: 'terminalThemes'): Tables['terminalThemes']
}

const getSidebarList: SidebarList = function <K extends SettingName> (type: K): Tables[K] {
  const { store } = window
  if (type === settingMap.terminalThemes) {
    return deepCopy([
      ...store.getTerminalThemes(),
      ...store.itermThemes
    ])
  }
  return deepCopy(store.getItems(type))
}

export default {
  addItem<K extends Collection> (item: Row<K>, type: K): void {
    return window.store.addItems([item], type)
  },

  addItems<K extends Collection> (objs: Row<K>[], type: K): void {
    const { store } = window
    const items: (string | object)[] = store.getItems(type)
    // Infer SSH authentication on the originating write. Otherwise each
    // receiving window can save the same upgrade and start another sync.
    // TS cannot narrow Row<K> from a check on the separate collection key.
    const rows = type === settingMap.bookmarks
      ? (objs as Bookmark[]).map(row => normalizeItemIcon(upgradeSshBookmark(row)))
      : objs.map(normalizeItemIcon)
    items.push(...rows)
  },

  editItem<K extends Collection> (id: DataId, updates: Partial<Row<K>>, type: K) {
    const { store } = window
    const items = store.getItems(type)
    const item = items.find(t => typeof t !== 'string' && t.id === id)
    if (!item) {
      return
    }
    Object.assign(item, normalizeItemIcon({ ...updates }))
  },

  delItem ({ id }: Identified, type: Collection) {
    const { store } = window
    const items = store.getItems(type)
    const index = items.findIndex(t => typeof t !== 'string' && t.id === id)
    if (index < 0) {
      return
    }
    items.splice(index, 1)
  },

  delItems: action(function (ids: Iterable<DataId>, type: Collection) {
    const { store } = window
    const items = store.getItems(type)
    const deleted: ReadonlySet<unknown> = new Set(ids)
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (typeof item === 'string') continue
      if (deleted.has(item.id)) {
        items.splice(i, 1)
      } else if (type === settingMap.bookmarkGroups) {
        const group = item as StoredBookmarkGroup
        if (!group.bookmarkGroupIds?.some(id => deleted.has(id))) continue
        // Include every original parent in the same diff, even for empty groups.
        group.bookmarkGroupIds = group.bookmarkGroupIds.filter(id => !deleted.has(id))
      }
    }
  }),

  onDelItem (item: Identified, type: SettingName) {
    const { store } = window
    if (item.id === store.settingItem.id) {
      const next = getInitItem(store.getItems(type), type)
      if (next) store.setSettingItem(next)
    }
  },

  getSidebarList,

  getItems<K extends keyof Tables> (type: K): Tables[K] {
    // Settings are virtual. All other keys name a table on the store.
    const key: keyof Tables = type
    return (key === 'setting' ? settingList() : window.store[key]) as Tables[K]
  },

  setItems<K extends Collection> (type: K, arr: StoreState[K]) {
    const state: StoreState = window.store
    state[type] = arr
  },

  adjustOrder (type: Collection, fromId: DataId, toId: DataId, insertAfter = false) {
    const { store } = window
    const items: Item[] = store.getItems(type)
    const fromIndex = items.findIndex(t => typeof t !== 'string' && t.id === fromId)
    const toIndex = items.findIndex(t => typeof t !== 'string' && t.id === toId)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
      return
    }
    // insertAfter lets the item land after the target, so the last
    // item can receive a drop (insertIndex can reach items.length).
    let insertIndex = insertAfter ? toIndex + 1 : toIndex
    const [removed] = items.splice(fromIndex, 1)
    // account for the index shift caused by the removal above
    if (fromIndex < insertIndex) {
      insertIndex = insertIndex - 1
    }
    items.splice(insertIndex, 0, removed)
  }
}
