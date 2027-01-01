/**
 * tabs related functions
 */

import { isEqual } from 'lodash-es'
import {
  splitConfig,
  statusMap,
  paneMap,
  terminalRemoteType,
  maxHistory
} from '../common/constants'
import { refs, refsStatic, sharedSshRequests, pendingTabMoves } from '../components/common/ref'
import message from '../components/common/message'
import { notifyNodePtyUnavailable } from '../common/node-pty-notification'
import deepCopy from 'json-deep-copy'
import generate from '../common/id-with-stamp'
import uid from '../common/uid'
import newTerm, { updateCount } from '../common/new-terminal.js'
import { action } from 'manate'
import { shouldCaptureTerminalReloadState } from '../components/terminal/ssh-reload-state.js'
import dangerousSessionFields from '../common/dangerous-session-fields'
import { isNativeRdpTab } from '../components/rdp/native-rdp.js'
import { publishTabEvent } from '../common/widget-tab-events'
import { isTabInUse } from '../common/tab-in-use'
import { tabsInDisplayOrder } from '../common/tab-order'
import confirmCloseTabs from '../components/tabs/confirm-close-tabs'

export function captureSshSessionState (tab, config) {
  return shouldCaptureTerminalReloadState(tab, config)
    ? refs.get(`term-${tab.id}`)?.getReloadState?.()
    : undefined
}

// The native Windows client runs independently. Processing would launch
// a second mstsc instance when the replacement tab mounts.
export function reopenedStatus (tab) {
  return isNativeRdpTab(tab) ? statusMap.default : statusMap.processing
}

// Check at drop time, before loading the move code, and again after any
// wait. A short command can finish while a new chunk or window loads.
export function canMoveDuringCommands (tabId) {
  const { store } = window
  // Batch Operations keeps its target in this window between steps,
  // including delays when neither a command nor a transfer is active.
  const runner = refsStatic.get('batch-op-runner')
  if (runner?.status === 'running' && runner.currentTabId === tabId) {
    message.warning('Wait for the batch operation to finish before moving this tab.')
    return false
  }
  if (store.hasMcpTerminalActivity(tabId)) {
    message.warning('Wait for the current MCP command to finish before moving this tab.')
    return false
  }
  if (store.hasQuickCommandActivity(tabId)) {
    message.warning('Finish or stop the quick command or recording before moving this tab.')
    return false
  }
  return true
}

export default {
  nextTabCount () {
    return updateCount()
  },

  /** @returns {import('./init-state.js').StoreTab[]} */
  getTabs () {
    return window.store.tabs
  },

  updateTabsStatus () {
    const { store } = window
    const tabIdSet = new Set(
      store.fileTransfers.map(d => d.tabId)
    )
    store.tabs.forEach(tab => {
      const t = tabIdSet.has(tab.id)
      if (Boolean(tab.isTransporting) !== t) {
        tab.isTransporting = t
      }
    })
  },

  /** @param {import('./init-state.js').StoreTab[]} list */
  setTabs (list) {
    window.store.tabs = list
  },

  delTab (id) {
    return window.store.removeTabs({ id })
  },

  confirmClosing (getClosing, onOk) {
    // Connections, transfers and IPC can change the list behind the dialog.
    // Only ask again if the action would now end an unlisted session.
    function check (confirmed = new Set()) {
      if (!window.store.config.confirmBeforeCloseTab) return onOk()
      const inUse = getClosing().filter(isTabInUse)
      if (inUse.every(tab => confirmed.has(tab.id))) return onOk()
      const listed = new Set(inUse.map(tab => tab.id))
      confirmCloseTabs(inUse, () => check(listed))
    }
    check()
  },

  // The tab bar, session list, shortcuts and stopped-session overlay close tabs
  // through here. Tabs that end by themselves or are closed by a program (shell
  // exit, "exit gracefully", move to another window, MCP, widgets) use delTab,
  // which never asks.
  // `nextId` is the tab to show when the active one is closed.
  closeTabs (closing, nextId) {
    const { store } = window
    const ids = new Set(closing.map(t => t.id))
    // Keep the original display order, but skip tabs that ended while asking.
    const getClosing = () => {
      const live = new Map(store.tabs.map(tab => [tab.id, tab]))
      return Array.from(ids, id => live.get(id)).filter(Boolean)
    }
    store.confirmClosing(getClosing, () => {
      const next = store.tabs.find(t => t.id === nextId)
      if (next) {
        for (const key of ['activeTabId', `activeTabId${next.batch}`]) {
          if (ids.has(store[key])) store[key] = nextId
        }
      }
      store.removeTabs(t => ids.has(t.id))
    })
  },

  closeTab (id) {
    const { store } = window
    store.closeTabs(store.tabs.filter(t => t.id === id))
  },

  closeTabsRight (id) {
    const { store } = window
    const target = store.tabs.find(t => t.id === id)
    if (!target) return
    const pane = store.tabs.filter(t => t.batch === target.batch)
    const tabs = tabsInDisplayOrder(pane, store.isMobile)
    const index = tabs.findIndex(t => t.id === id)
    store.closeTabs(tabs.slice(index + 1), id)
  },

  reloadTab (tabId = window.store.activeTabId) {
    const { store } = window
    const { tabs } = store
    const index = tabs.findIndex(t => t.id === tabId)

    // If tab not found, do nothing
    if (index === -1) {
      return
    }

    const oldTab = tabs[index]
    const oldBatch = oldTab.batch

    // Reload state is captured only for a shell terminal refresh/reconnect
    // (ssh, local, telnet, serial). Closing a tab goes through removeTabs
    // and never reaches this code path.
    const reloadState = captureSshSessionState(oldTab, store.config)

    // Create copy of old tab with new ID
    const newTab = {
      ...oldTab,
      tabCount: store.nextTabCount(),
      id: generate(), // Need to create new ID
      status: reopenedStatus(oldTab)
    }
    delete newTab._reloadState
    // Keepalive is per-session runtime state (the toolbar heartbeat icon /
    // MCP set_electerm_terminal_keepalive), not a connection property: a
    // reloaded session starts with a fresh terminal that is not sending
    // keepalives, so the flag must not be carried over.
    delete newTab.keepaliveEnabled
    delete newTab.sshTunnelResults
    // the reloaded shell has not emitted an OSC title yet; don't show the old one
    delete newTab.oscTitle
    if (reloadState) {
      newTab._reloadState = reloadState
    }

    // Add new tab at next index
    tabs.splice(index + 1, 0, newTab)
    store.updateHistory(newTab)

    // Remove old tab
    tabs.splice(index, 1)

    // Update active tab id synchronously (same as addTab) so the new tab's
    // container is already visible (display:block) by the time its Terminal
    // mounts. Deferring this via setTimeout(0) left the container hidden at
    // mount time, causing the initial fit()/createTerm() to use xterm's
    // default 80x24 size instead of the real fitted size - which then got
    // baked into the remote pty and only partially corrected later, leaving
    // full-screen apps like tmux/vim rendering at the wrong size.
    if (store.activeTabId === tabId) {
      store.activeTabId = newTab.id
    }

    // Update batch current tab ID if needed
    const batchProp = `activeTabId${oldBatch}`
    if (store[batchProp] === tabId) {
      store[batchProp] = newTab.id
    }

    publishTabEvent('tabOpen', newTab)
    return newTab
  },

  reloadAllTabs () {
    const { store } = window
    const { tabs } = store
    // Reload all tabs with a small delay between each to avoid conflicts
    tabs.forEach((tab, index) => {
      setTimeout(() => {
        store.reloadTab(tab.id)
      }, index * 100) // 100ms delay between each reload
    })
  },

  duplicateTab (tabId, reuseConnection = false) {
    const { store } = window
    const { tabs } = store

    // Find the target tab and its index
    const targetIndex = tabs.findIndex(t => t.id === tabId)
    if (targetIndex === -1) {
      return
    }

    const sourceTab = tabs[targetIndex]
    const source = reuseConnection && refs.get(`term-${tabId}`)?.sshShareToken
    if (reuseConnection && !source) return
    const sessionState = !reuseConnection && captureSshSessionState(sourceTab, store.config)
    const duplicatedTab = {
      ...deepCopy(sourceTab),
      id: generate(),
      tabCount: store.nextTabCount(),
      status: reopenedStatus(sourceTab),
      isTransporting: undefined
    }
    delete duplicatedTab._reloadState
    // see reloadTab: keepalive is per-session runtime state, never inherited
    delete duplicatedTab.keepaliveEnabled
    delete duplicatedTab.sshTunnelResults
    delete duplicatedTab.oscTitle
    if (sessionState) {
      duplicatedTab._reloadState = sessionState
    }

    // Insert the duplicated tab after the source tab
    tabs.splice(targetIndex + 1, 0, duplicatedTab)
    if (reuseConnection) sharedSshRequests.set(tabs[targetIndex + 1], { pid: tabId, token: source })
    store.updateHistory(duplicatedTab)

    // Set the duplicated tab as current
    store.activeTabId = duplicatedTab.id
    store[`activeTabId${sourceTab.batch}`] = duplicatedTab.id
    publishTabEvent('tabOpen', duplicatedTab)
  },

  moveTabToNewWindow (tabId, position) {
    return window.store.moveTabToWindow(tabId, null, position)
  },

  async moveTabToWindow (tabId, ticket, position) {
    try {
      if (!canMoveDuringCommands(tabId)) return ticket ? window.pre.runGlobalAsync('offerTab', ticket, null) : false
      const { default: move } = await import('./tab-move.js')
      return move(tabId, ticket, position)
    } catch (err) {
      window.store.onError(err)
      return ticket ? window.pre.runGlobalAsync('offerTab', ticket, null) : false
    }
  },

  async receiveTab ({ ticket, tab, snapshot }, batch, targetId, after) {
    const { store, pre } = window
    if (store.tabs.some(t => t.id === tab.id)) return pre.runGlobalAsync('claimTab', ticket, false)
    if (!snapshot && !await pre.runGlobalAsync('claimTab', ticket, true)) return false
    const anchor = store.tabs.findIndex(t => t.id === targetId && t.batch === batch)
    const index = anchor < 0 ? undefined : anchor + Number(!!after)
    const id = store.addTab(tab, index, batch, snapshot && { ticket, snapshot })
    if (!id && snapshot) return pre.runGlobalAsync('claimTab', ticket, false)
    store.focus()
    return !!id
  },

  // only toggles the flag: the tabs bar renders pinned tabs first,
  // store.tabs order itself is never changed by pinning
  pinTab (tabId, isPinned = true) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab || Boolean(tab.isPinned) === isPinned) {
      return
    }
    tab.isPinned = isPinned
  },

  closeOtherTabs (id) {
    const { store } = window
    const { tabs } = store
    const targetTab = tabs.find(t => t.id === id)
    if (!targetTab) {
      return
    }
    store.closeTabs(tabs.filter(t => t.id !== id && t.batch === targetTab.batch), id)
  },

  removeTabs (condition) {
    const { tabs } = window.store
    const removedIds = []

    if (typeof condition === 'function') {
      for (let i = tabs.length - 1; i >= 0; i--) {
        const tab = tabs[i]
        if (condition(tab, i)) {
          removedIds.push(tab.id)
          tabs.splice(i, 1)
        }
      }
    } else {
      const keys = Object.keys(condition)
      if (keys.length === 1) {
        const key = keys[0]
        const value = condition[key]
        for (let i = tabs.length - 1; i >= 0; i--) {
          const tab = tabs[i]
          if (tab[key] === value) {
            removedIds.push(tab.id)
            tabs.splice(i, 1)
          }
        }
      } else {
        for (let i = tabs.length - 1; i >= 0; i--) {
          let match = true
          const tab = tabs[i]
          for (const key in condition) {
            if (tab[key] !== condition[key]) {
              match = false
              break
            }
          }
          if (match) {
            removedIds.push(tab.id)
            tabs.splice(i, 1)
          }
        }
      }
    }

    if (removedIds.length) {
      window.store.fixCurrentTabIds(tabs, removedIds)
      // a quick command waiting on a delay would otherwise linger until
      // the delay ends
      for (const id of removedIds) {
        window.store.stopQuickCommand(id)
      }
      // keep what was recorded in a closed tab, the user can still save it
      if (removedIds.includes(window.store.qmRecording?.tabId)) {
        window.store.stopQuickCommandRecording()
      }
    }
  },

  fixCurrentTabIds (remainingTabs, removedIds) {
    const store = window.store
    const removedSet = new Set(removedIds)
    const batchFirstTabs = {}
    const currentIdNeedFix = removedSet.has(store.activeTabId)
    const copiedTabs = remainingTabs.map(t => ({
      id: t.id,
      batch: t.batch,
      tabCount: t.tabCount
    })).sort((a, b) => b.tabCount - a.tabCount)
    // Get first valid tab for each batch
    for (const tab of copiedTabs) {
      if (!batchFirstTabs[tab.batch]) {
        batchFirstTabs[tab.batch] = tab.id
      }
    }

    // Moving the only tab in a pane leaves that pane empty. Never point
    // it at a tab in a different pane, or route keys to the departed tab.
    const count = splitConfig[store.layout].children
    for (let batch = 0; batch < count; batch++) {
      const key = 'activeTabId' + batch
      if (!store[key] || removedSet.has(store[key])) store[key] = batchFirstTabs[batch] || ''
    }
    if (currentIdNeedFix) {
      const batch = batchFirstTabs[store.currentLayoutBatch]
        ? store.currentLayoutBatch
        : remainingTabs[0]?.batch
      if (batch === undefined) store.activeTabId = ''
      else store.clickTab(store['activeTabId' + batch], batch)
    }
    store.focus()
  },

  initFirstTab (batch) {
    const { store } = window
    if (batch !== undefined) {
      store.addTab(undefined, undefined, batch)
      return
    }
    const { layout } = store
    const batchCount = splitConfig[layout].children || 1
    for (let i = 0; i < batchCount; i++) {
      store.addTab(undefined, undefined, i)
    }
  },

  updateTab (id, update) {
    const { store } = window
    const { tabs } = store

    // Find the target tab
    const targetIndex = tabs.findIndex(t => t.id === id)
    if (targetIndex === -1) {
      return
    }
    // Directly update the tab properties
    const tab = tabs[targetIndex]
    const previousStatus = tab.status
    Object.assign(tab, update)
    if (tab.status !== previousStatus) {
      publishTabEvent('tabStatusChange', tab)
    }
  },

  clickTab (id, batch) {
    const { store } = window

    // Update current batch
    store.currentLayoutBatch = batch

    // Update current tab id
    store.activeTabId = id

    // Update batch-specific current tab id
    store[`activeTabId${batch}`] = id
  },

  addTab (newTab, index, batch, move) {
    const isFreshTab = newTab === undefined
    if (isFreshTab) {
      newTab = newTerm()
    }
    if (
      (!newTab.type || newTab.type === 'local') &&
      !newTab.host &&
      !window.store.hasNodePty
    ) {
      // Startup reports the failed check once, even with multiple split panes.
      if (window.store.configLoaded) notifyNodePtyUnavailable()
      return
    }
    const { store } = window
    const { tabs } = store
    newTab.tabCount = store.nextTabCount()
    // Sanitize batch: MCP/AI callers may pass a missing, string, or
    // out-of-range batch which would crash Sessions (sizes[batch]
    // undefined). Clamp to a valid pane index for the current layout.
    let batchNum = batch ?? newTab.batch ?? window.openTabBatch ?? window.store.currentLayoutBatch
    batchNum = Number(batchNum)
    const maxBatch = (splitConfig[store.layout] && splitConfig[store.layout].children) || 1
    if (!Number.isInteger(batchNum) || batchNum < 0 || batchNum >= maxBatch) {
      batchNum = Number(window.store.currentLayoutBatch) || 0
      if (!Number.isInteger(batchNum) || batchNum < 0 || batchNum >= maxBatch) {
        batchNum = 0
      }
    }
    newTab.batch = batchNum
    // Keepalive is per-session runtime state set by the toolbar heartbeat
    // icon / MCP set_electerm_terminal_keepalive on an already-open tab.
    // Every path that creates a tab (history replay, bookmark open, MCP
    // open_tab, clone-to-layout) funnels through here, so strip it once:
    // a brand-new tab must not render as keepalive-on while its terminal
    // is not actually sending keepalives.
    if (!move) {
      delete newTab.keepaliveEnabled
      delete newTab.sshTunnelResults
      // Only a live session may carry its internal OSC title between windows.
      delete newTab.oscTitle
      if (!isFreshTab) delete newTab.autoTitle
    }
    if (!newTab.id) {
      newTab.id = generate()
    }
    if (!newTab.status) {
      newTab.status = statusMap.processing
    }
    if (!newTab.pane) {
      newTab.pane = paneMap.terminal
    }
    if (typeof index === 'number' && index >= 0 && index <= tabs.length) {
      tabs.splice(index, 0, newTab)
    } else {
      tabs.push(newTab)
    }
    store[`activeTabId${batchNum}`] = newTab.id
    store.activeTabId = newTab.id
    store.currentLayoutBatch = batchNum
    if (move) {
      // Never persist a transfer ticket or terminal contents in tab data.
      pendingTabMoves.set(tabs.find(t => t.id === newTab.id), move)
    } else {
      store.updateHistory(newTab)
    }
    publishTabEvent('tabOpen', newTab)
    return newTab.id
  },

  ipcOpenTab (parsed) {
    const safeTab = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => !dangerousSessionFields.includes(key))
    )
    return window.store.addTab(safeTab)
  },

  clickBioTab (diff) {
    const { store } = window
    const { tabs, activeTabId } = store

    // Find the current tab index and its batch
    const currentIndex = tabs.findIndex(t => t.id === activeTabId)

    if (currentIndex === -1) {
      return // Current tab not found, do nothing
    }

    const currentBatch = tabs[currentIndex].batch

    // Function to find the next valid tab index
    const findNextTabIndex = (startIndex, direction) => {
      let nextIndex = startIndex
      do {
        nextIndex = (nextIndex + direction + tabs.length) % tabs.length
        if (tabs[nextIndex].batch === currentBatch) {
          return nextIndex
        }
      } while (nextIndex !== startIndex)
      return -1 // No other tabs in the same batch
    }

    // Find the next tab index
    const nextIndex = findNextTabIndex(currentIndex, diff)

    // If a valid next tab is found, update the activeTabId
    if (nextIndex !== -1 && nextIndex !== currentIndex) {
      store.activeTabId = tabs[nextIndex].id
      store[`activeTabId${currentBatch}`] = tabs[nextIndex].id
    }
  },

  changeActiveTabId (id) {
    const { store } = window
    const { tabs } = store
    const tab = tabs.find(t => t.id === id)
    if (!tab) {
      return
    }
    store.activeTabId = id
    store[`activeTabId${tab.batch}`] = id
    store.focus()
  },

  updateHistory (tab) {
    // A one-use invitation is neither reusable nor suitable for synced history.
    if (tab.type === terminalRemoteType && tab.remoteRoom) return
    if (
      !tab.type &&
      !tab.host
    ) {
      return
    }
    // a tab opened by a custom widget carries credentials that widget produced
    // (a password manager, for instance); they must not be copied into the
    // connection history, which is synced
    if (typeof tab.from === 'string' && tab.from.startsWith('widget:')) {
      return
    }
    const { store } = window
    if (store.config.disableConnectionHistory) {
      return
    }
    const tabPropertiesExcludes = [
      'id',
      'from',
      'srcId',
      'status',
      'pane',
      'batch',
      'tabCount',
      'sftpCreated',
      'sshSftpSplitView',
      'sshTunnelResults',
      'displayRaw',
      'autoReConnect',
      '_reloadState',
      'isPinned',
      'oscTitle',
      'autoTitle'
    ]
    // A Remote invitation may contain a rotating or static password. Never
    // copy it from the live tab into synced connection history.
    if (tab.type === terminalRemoteType) tabPropertiesExcludes.push('password')
    const { history } = store
    const index = history.filter(d => d.id && d.tab).findIndex(d => {
      for (const key in tab) {
        if (tabPropertiesExcludes.includes(key)) {
          continue
        }
        if (!isEqual(d.tab[key], tab[key])) {
          return false
        }
      }
      return true
    })
    if (index === -1) {
      const copiedTab = deepCopy(tab)
      tabPropertiesExcludes.forEach(d => {
        delete copiedTab[d]
      })
      return history.unshift({
        tab: copiedTab,
        time: Date.now(),
        count: 1,
        id: uid()
      })
    }
    const match = history[index]
    match.count = (match.count || 0) + 1
    match.time = Date.now()
    action(function () {
      const [m] = history.splice(index, 1)
      history.unshift(m)
      if (history.length > maxHistory) {
        history.pop()
      }
    })()
  },

  remoteList (tabId) {
    const sftp = refs.get('sftp-' + tabId)
    if (sftp) {
      sftp.remoteListDebounce()
    }
  },

  localList (tabId) {
    const sftp = refs.get('sftp-' + tabId)
    if (sftp) {
      sftp.localListDebounce()
    }
  }
}
