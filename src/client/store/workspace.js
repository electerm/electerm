/**
 * workspace related functions
 */

import {
  settingMap,
  splitConfig
} from '../common/constants'
import getInitItem from '../common/init-setting-item'
import generate from '../common/uid'

export default {
  /**
   * Get current workspace state (layout + tabs for each batch)
   */
  getCurrentWorkspaceState () {
    const { store } = window
    const { layout, tabs } = store
    // Group tabs by batch and get bookmark srcIds
    const tabsByBatch = {}
    for (const tab of tabs) {
      const batch = tab.batch || 0
      if (!tabsByBatch[batch]) {
        tabsByBatch[batch] = []
      }
      // Store srcId (bookmark id) if available, otherwise store basic connection info
      if (tab.srcId) {
        tabsByBatch[batch].push({
          srcId: tab.srcId,
          sshSftpSplitView: tab.sshSftpSplitView
        })
      }
    }
    return {
      layout,
      tabsByBatch
    }
  },

  /**
   * Save current workspace
   * @param {string} name
   * @param {string | null} [id]
   */
  saveWorkspace (name, id = null) {
    const { store } = window
    const state = store.getCurrentWorkspaceState()
    const previous = id && store.workspaces.find(w => w.id === id)
    const now = Date.now()
    const workspace = {
      id: id || generate(),
      name,
      ...state,
      createdAt: previous?.createdAt ?? now,
      // Advance the snapshot timestamp even for two saves in the same millisecond.
      updatedAt: previous?.updatedAt === now ? now + 1 : now
    }
    if (id) {
      // Update existing
      store.editItem(id, workspace, settingMap.workspaces)
    } else {
      // Add new
      store.addItem(workspace, settingMap.workspaces)
    }
    return workspace
  },

  /**
   * Load a workspace - set layout and open tabs
   */
  loadWorkspace (workspaceId) {
    const { store } = window
    const workspace = store.workspaces.find(w => w.id === workspaceId)
    store.loadWorkspaceState(workspace)
  },

  // Loading a workspace closes every open tab, so the menu asks first.
  // Startup calls loadWorkspace or loadWorkspaceState, which never ask.
  switchWorkspace (workspaceId) {
    const { store } = window
    store.confirmClosing(() => store.tabs, () => store.loadWorkspace(workspaceId))
  },

  loadWorkspaceState (workspace) {
    const { store } = window
    if (!workspace || !Object.hasOwn(splitConfig, workspace.layout) || !workspace.tabsByBatch) {
      return
    }
    const { layout, tabsByBatch } = workspace

    // Close all existing tabs first
    store.removeTabs(() => true)

    // Set layout
    store.setLayout(layout)
    // Open tabs for each batch
    for (const [batchStr, tabInfos] of Object.entries(tabsByBatch)) {
      const batch = parseInt(batchStr, 10)
      if (!Array.isArray(tabInfos)) continue
      for (const tabInfo of tabInfos) {
        if (tabInfo?.srcId) {
          store.onSelectBookmark(tabInfo.srcId, batch, tabInfo.sshSftpSplitView)
        }
      }
    }
  },

  /**
   * Delete a workspace
   */
  deleteWorkspace (id) {
    window.store.delItem({ id }, settingMap.workspaces)
  },

  /**
   * Open workspace settings
   */
  openWorkspaceSettings () {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.workspaces
    })
    store.setSettingItem(getInitItem([], settingMap.workspaces))
    store.openSettingModal()
  }
}
