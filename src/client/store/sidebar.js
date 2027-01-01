/**
 * sidebar
 */

import {
  openedSidebarKey,
  sidebarPinnedKey
} from '../common/constants'
import * as ls from '../common/safe-local-storage'

export default {
  expandBookmarks () {
    const { store } = window
    window.store.expandedKeys = store.getBookmarkGroupsTotal().map(g => g.id)
  },

  collapseBookmarks () {
    const { store } = window
    store.expandedKeys = []
  },

  // Single entry point for opening/closing the left side panel from the
  // sidebar icons. The panel is a toggle: call again to close. It also
  // re-centers the pin behaviour so every open/close transition goes
  // through this one method.
  openLeftSidePanel (field = 'bookmarks') {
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

  handlePin (pinned) {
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

  handleSidebarPanelTab (tab) {
    window.store.sidebarPanelTab = tab
  },

  setOpenedSideBar (v) {
    ls.setItem(openedSidebarKey, v)
    window.store.openedSideBar = v
  }
}
