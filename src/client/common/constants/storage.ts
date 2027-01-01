export { termLSPrefix } from '../safe-local-storage.ts'

// Keep the original keys for existing single-window profiles and web.
export const windowStorageKeys = new Set<string>()
function windowKey (key: string) {
  const id = window.pre?.windowSlot ? key + ':' + window.pre.windowSlot : key
  windowStorageKeys.add(id)
  return id
}

export const layoutLsKey = windowKey('layout')
export const openedSidebarKey = windowKey('opened-sidebar')
export const sidebarPinnedKey = windowKey('sidebar-pinned')
export const leftSideBarOpenKey = windowKey('left-side-bar-open')
export const pinnedQuickCommandBarKey = windowKey('pinned-quick-command-bar')
export const leftSidePanelWidthKey = windowKey('left-sidebar-width')
export const rightSidebarWidthKey = windowKey('right-sidebar-width')
export const rightPanelPinnedKey = windowKey('right-panel-pinned')
export const cmdHistoryInRightPanelKey = windowKey('cmd-history-in-right-panel')
export const quickCommandsInRightPanelKey = windowKey('quick-commands-in-right-panel')
export const addPanelWidthLsKey = windowKey('addPanelWidth')
export const layoutSplitsLsKey = windowKey('layout-splits')
export const sftpDefaultSortSettingKey = windowKey('sftp-default-sort')
export const expandedKeysLsKey = windowKey('expanded-keys')
export const startupWorkspaceLsKey = windowKey('startup-workspace')
export const checkedKeysLsKey = windowKey('checked-keys')
export const lastAiChatSessionIdKey = windowKey('last-ai-chat-session-id')

export const shortcutBarLsKey = 'shortcut-bar-buttons'
export const qmSortByFrequencyKey = 'qm-sort-by-frequency'
export const qmGroupByLabelKey = 'qm-group-by-label'
export const qmCollapsedLabelsKey = 'qm-collapsed-labels'
export const batchInputLsKey = 'batch-inputs'
export const resolutionsLsKey = 'custom-resolution-key'
export const quickCommandLabelsLsKey = 'quick-command-label'
export const localAddrBookmarkLsKey = 'local-addr-bookmark-keys'
export const treeSortLsKey = 'tree-sort'
export const aiChatModeLsKey = 'ai-chat-mode'
export const aiAutoCompressLsKey = 'ai-auto-compress'
export const aiTermOfUseConfirmedLsKey = 'ai-term-of-use-confirmed'
export const syncTermOfUseConfirmedLsKey = 'sync-term-of-use-confirmed'
export const sshConfigLoadKey = 'ssh-config-loaded'
export const sshConfigKey = 'ignore-ssh-config'
export const connectionHoppingWarnKey = 'connectionHoppingWarnned'
export const syncServerDataKey = 'sync-server-data'
