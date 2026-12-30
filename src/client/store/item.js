/**
 * common db op
 */

import deepCopy from 'json-deep-copy'
import { action } from 'manate'
import {
  settingMap
} from '../common/constants'
import settingList from '../common/setting-list'
import getInitItem from '../common/init-setting-item'
import { normalizeIcon } from '../common/icon-value'
import { upgradeSshBookmark } from '../common/ssh-auth-fields.js'

// Bookmarks and bookmark groups can arrive from the form, a synced file or an
// MCP/AI caller. Only the three shapes renderer/icon-value.js understands are
// kept, everything else is dropped here instead of being synced around.
function normalizeItemIcon (obj) {
  if (obj && Object.prototype.hasOwnProperty.call(obj, 'icon')) {
    obj.icon = normalizeIcon(obj.icon)
  }
  return obj
}

export default Store => {
  Store.prototype.addItem = function (item, type) {
    return window.store.addItems([item], type)
  }

  Store.prototype.addItems = function (objs, type) {
    const { store } = window
    const items = store.getItems(type)
    // Infer SSH authentication on the originating write. Otherwise each
    // receiving window can save the same upgrade and start another sync.
    const rows = type === settingMap.bookmarks ? objs.map(upgradeSshBookmark) : objs
    items.push(...rows.map(normalizeItemIcon))
  }

  Store.prototype.editItem = function (id, updates, type) {
    const { store } = window
    const items = store.getItems(type)
    const item = items.find(t => t.id === id)
    if (!item) {
      return
    }
    Object.assign(item, normalizeItemIcon({ ...updates }))
  }

  Store.prototype.delItem = function ({ id }, type) {
    const { store } = window
    const items = store.getItems(type)
    const index = items.findIndex(t => t.id === id)
    if (index < 0) {
      return
    }
    items.splice(index, 1)
  }

  Store.prototype.delItems = action(function (ids, type) {
    const { store } = window
    const items = store.getItems(type)
    const deleted = new Set(ids)
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (deleted.has(item.id)) {
        items.splice(i, 1)
      } else if (type === settingMap.bookmarkGroups && item.bookmarkGroupIds?.some(id => deleted.has(id))) {
        // Include every original parent in the same diff, even for empty groups.
        item.bookmarkGroupIds = item.bookmarkGroupIds.filter(id => !deleted.has(id))
      }
    }
  })

  Store.prototype.onDelItem = function (item, type) {
    const { store } = window
    if (item.id === store.settingItem.id) {
      store.setSettingItem(getInitItem(
        store.getItems(type),
        type
      ))
    }
  }

  Store.prototype.getSidebarList = function (type) {
    const { store } = window
    if (type === settingMap.terminalThemes) {
      return deepCopy([
        ...store.getTerminalThemes(),
        ...store.itermThemes
      ])
    }
    return deepCopy(store.getItems(type))
  }

  Store.prototype.getItems = function (type) {
    if (type === 'setting') {
      return settingList()
    }
    return window.store[type]
  }

  Store.prototype.setItems = function (type, arr) {
    window.store[type] = arr
  }

  Store.prototype.adjustOrder = function (type, fromId, toId, insertAfter = false) {
    const { store } = window
    const items = store.getItems(type)
    const fromIndex = items.findIndex(t => t.id === fromId)
    const toIndex = items.findIndex(t => t.id === toId)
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
