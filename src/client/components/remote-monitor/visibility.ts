import type { ClientStore } from '../../types/platform'

export function getRemoteMonitorTab (store: ClientStore) {
  return store.tabs.find(tab => tab.id === store.activeTabId) || store.currentTab
}

export function isRemoteMonitorBarVisible (store: ClientStore) {
  const tab = getRemoteMonitorTab(store)
  // Read the pane explicitly so the Manate observer refreshes the global row
  // when an SSH tab switches between terminal and SFTP views.
  const pane = tab?.pane
  const isSsh = tab?.host && (
    tab.type === 'ssh' || tab.type === undefined
  )
  return !!store.config.remoteMonitorBarEnabled &&
    !!isSsh &&
    tab.disableRemoteMonitoring !== true &&
    pane !== undefined &&
    !store.showModal &&
    !(store.rightPanelVisible && store.rightPanelTab === 'info')
}
