/**
 * sidebar
 */

import {
  openedSidebarKey,
  sidebarPinnedKey
} from '../common/constants'
import * as ls from '../common/safe-local-storage'
import type { BookmarkId } from './init-state'

type SidebarTab = 'bookmarks' | 'history'

export default {
  expandBookmarks () {
    const { store } = window
    const expandedKeys: BookmarkId[] = []
    for (const group of store.getBookmarkGroupsTotal()) {
      // Before profile load the default group is a serialized placeholder.
      if (typeof group !== 'string') expandedKeys.push(group.id)
    }
    store.expandedKeys = expandedKeys
  },

  collapseBookmarks () {
    const { store } = window
    store.expandedKeys = []
  },

  // Single entry point for opening/closing the left side panel from the
  // sidebar icons. The panel is a toggle: call again to close. It also
  // re-centers the pin behaviour so every open/close transition goes
  // through this one method.
  openLeftSidePanel (field: SidebarTab = 'bookmarks') {
    const { store } = window
    // A pinned panel is already open, so there is nothing to toggle — except
    // on mobile, where pinning is not a reachable mode (no pin control) and
    // the panel is a full-width overlay. Honouring a stale desktop pin here
    // would leave the bookmark button dead on arrival.
    if (store.pinned && !store.isMobile) {
      return
    }
    store.setOpenedSideBar(store.openedSideBar ? '' : field)
  },

  handlePin () {
    const { store } = window
    const current = !store.pinned
    ls.setItem(sidebarPinnedKey, current + '')
    store.pinned = current
    if (!current) {
      store.setOpenedSideBar('')
    }
  },

  handleCloseSidebar () {
    const { store } = window
    if (store.pinned) {
      ls.setItem(sidebarPinnedKey, 'false')
      store.pinned = false
    }
    store.setOpenedSideBar('')
  },

  // Ant Design reports the selected key as a string.
  handleSidebarPanelTab (tab: string) {
    if (tab !== 'bookmarks' && tab !== 'history') return
    window.store.sidebarPanelTab = tab
  },

  setOpenedSideBar (v: SidebarTab | '') {
    ls.setItem(openedSidebarKey, v)
    window.store.openedSideBar = v
  }
}
