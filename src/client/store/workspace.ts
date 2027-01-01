/**
 * workspace related functions
 */

import { isSplitLayout } from '../common/constants/layout.ts'
import { settingMap } from '../common/constants/settings.ts'
import getInitItem from '../common/init-setting-item.ts'
import generate from '../common/uid.ts'
import type { BookmarkId } from './init-state'

interface WorkspaceTab {
  srcId: BookmarkId
  sshSftpSplitView?: boolean
}

interface WorkspaceState {
  layout: string
  tabsByBatch: Partial<Record<number, WorkspaceTab[]>>
}

// Older profile rows may have only a name, without a saved layout or dates.
export type StoredWorkspace = Partial<WorkspaceState> & {
  id: string
  name: string
  createdAt?: number
  updatedAt?: number
}

function isWorkspaceTab (value: unknown): value is WorkspaceTab {
  return !!value && typeof value === 'object' && 'srcId' in value &&
    (typeof value.srcId === 'string' || typeof value.srcId === 'number') &&
    (!('sshSftpSplitView' in value) || value.sshSftpSplitView === undefined || typeof value.sshSftpSplitView === 'boolean')
}

export default {
  /**
   * Get current workspace state (layout + tabs for each batch)
   */
  getCurrentWorkspaceState (): WorkspaceState {
    const { store } = window
    const { layout, tabs } = store
    // Group tabs by batch and get bookmark srcIds
    const tabsByBatch: WorkspaceState['tabsByBatch'] = {}
    for (const tab of tabs) {
      const batch = tab.batch || 0
      const entries = tabsByBatch[batch] ??= []
      // Keep empty panes, but only save tabs that can be reopened by bookmark.
      if (tab.srcId) {
        entries.push({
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

  saveWorkspace (name: string, id: string | null = null) {
    const { store } = window
    const state = store.getCurrentWorkspaceState()
    const previous = id ? store.workspaces.find(w => w.id === id) : undefined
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
  loadWorkspace (workspaceId: string) {
    const { store } = window
    const workspace = store.workspaces.find(w => w.id === workspaceId)
    store.loadWorkspaceState(workspace)
  },

  // Loading a workspace closes every open tab, so the menu asks first.
  // Startup calls loadWorkspace or loadWorkspaceState, which never ask.
  switchWorkspace (workspaceId: string) {
    const { store } = window
    store.confirmClosing(() => store.tabs, () => store.loadWorkspace(workspaceId))
  },

  // Startup also calls this with unchecked JSON from local storage.
  loadWorkspaceState (workspace: unknown) {
    const { store } = window
    if (!workspace || typeof workspace !== 'object' ||
      !('layout' in workspace) || !('tabsByBatch' in workspace)) {
      return
    }
    const { layout, tabsByBatch } = workspace
    if (!isSplitLayout(layout) || !tabsByBatch || typeof tabsByBatch !== 'object') return

    // Close all existing tabs first
    store.removeTabs(() => true)

    // Set layout
    store.setLayout(layout)
    // Open tabs for each batch
    for (const [batchStr, tabInfos] of Object.entries(tabsByBatch)) {
      const batch = parseInt(batchStr, 10)
      if (!Array.isArray(tabInfos)) continue
      for (const tabInfo of tabInfos) {
        if (isWorkspaceTab(tabInfo) && tabInfo.srcId) {
          store.onSelectBookmark(tabInfo.srcId, batch, tabInfo.sshSftpSplitView)
        }
      }
    }
  },

  /**
   * Delete a workspace
   */
  deleteWorkspace (id: string) {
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
