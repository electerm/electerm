import uid from '../common/uid.ts'
import { bellAttention, bellNotifyAllowed } from '../common/tab-bell.ts'
import { showDesktopNotification } from '../common/desktop-notification.ts'
import createTitle from '../common/create-title.tsx'
import type { StoreTab } from './init-state'

// Electron prepends the origin to the tag. Windows rejects the resulting
// toast ID above 64 characters. Tab numbers are unique within one window.
const bellTagPrefix = 'bell-' + uid() + '-'

// createTitle masks the host when hideIP is on. The tab title comes first, so
// a message cannot pass for one from another tab.
function showBellNotification (tab: StoreTab, message: string) {
  showDesktopNotification({
    body: '\u{1F514} ' + createTitle(tab) + (message ? '\n' + message : ''),
    // One notification per tab on screen: a newer bell replaces the older.
    tag: bellTagPrefix + tab.tabCount
  }, () => {
    const current = window.store.tabs.find(t => t.id === tab.id)
    if (current) {
      window.store.clickTab(current.id, current.batch)
    }
  })
}

export default {
  // The header can remount during a layout change. Keep its lock and the
  // four-second activity signal read by MCP with the live session instead.
  notifyTabOnData (tabId: string, at = Date.now()) {
    const { tabActivity, tabs } = window.store
    const current = tabActivity.get(tabId)
    const remaining = at + 4000 - Date.now()
    if (remaining <= 0 || current?.type === 'password' || !tabs.some(t => t.id === tabId)) return
    clearTimeout(current?.timer)
    const timer = setTimeout(() => tabActivity.delete(tabId), remaining)
    tabActivity.set(tabId, { type: 'feed', timer, at })
  },

  // The terminal in a tab rang the bell (BEL) or sent a notification message
  // (OSC 9, OSC 777). Shows a bell icon on the tab when it is not shown and, if
  // the terminalBell setting asks for it, a desktop notification when electerm
  // is not focused; clicking the notification brings the window back on that
  // tab.
  notifyTabBell (tabId: string, message = '') {
    const { store } = window
    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab) {
      return
    }
    const { mark, desktop } = bellAttention({
      mode: store._config.terminalBell,
      visible: store[`activeTabId${tab.batch}`] === tabId,
      windowFocused: document.hasFocus()
    })
    if (mark) {
      store.ringingTabIds.add(tabId)
    }
    // The program controls the message, so hideIP cannot mask a host in it.
    const text = store._config.hideIP ? '' : message
    if (desktop && window.Notification?.permission === 'granted' && bellNotifyAllowed(tabId, Date.now(), !!text)) {
      showBellNotification(tab, text)
    }
  },

  notifyTabPasswordPrompt (tabId: string) {
    const { tabActivity, tabs } = window.store
    if (!tabs.some(t => t.id === tabId)) return
    clearTimeout(tabActivity.get(tabId)?.timer)
    tabActivity.set(tabId, { type: 'password' })
  },

  clearTabPasswordPrompt (tabId: string) {
    const { tabActivity } = window.store
    if (tabActivity.get(tabId)?.type === 'password') tabActivity.delete(tabId)
  }
}
