/**
 * tabs related functions
 */

import { isEqual } from 'lodash-es'
import {
  isSplitLayout,
  splitConfig,
  statusMap,
  paneMap,
  terminalRemoteType,
  maxHistory
} from '../common/constants'
import { refsStatic, sharedSshRequests, pendingTabMoves, getTerminalRef, getSftpRef } from '../components/common/ref'
import message from '../components/common/message'
import { notifyNodePtyUnavailable } from '../common/node-pty-notification'
import deepCopy from 'json-deep-copy'
import generate from '../common/id-with-stamp'
import uid from '../common/uid'
import { reopenTab } from '../models/tab.ts'
import newTerm, { updateCount } from '../common/new-terminal.ts'
import { action } from 'manate'
import { shouldCaptureTerminalReloadState } from '../components/terminal/ssh-reload-state.js'
import { checkLaunchIdentity } from '../common/ssh-auth-fields.ts'
import dangerousSessionFields from '../common/dangerous-session-fields'
import { isNativeRdpTab } from '../components/rdp/native-rdp.js'
import { publishTabEvent } from '../common/widget-tab-events'
import { isTabInUse } from '../common/tab-in-use'
import { tabsInDisplayOrder } from '../common/tab-order'
import confirmCloseTabs from '../components/tabs/confirm-close-tabs'
import type { ParsedQuickConnect } from '../common/parse-quick-connect'
import type { Endpoint } from '../models/profile'
import type { StoreTab } from './init-state'
import type { StoreConfig } from '../types/platform'
import type { DataId } from '../common/bookmark-types'
import type { MovePosition, PendingTabMove, TabOffer } from '../types/tab-move'
import type { Without } from '../models/overlay'

export type TabInput = Partial<Without<StoreTab, 'batch'>> & { batch?: number | string }

export function paneCount (layout: string) {
  return isSplitLayout(layout) ? splitConfig[layout].children : 1
}

export function captureSshSessionState (tab: StoreTab, config: Partial<StoreConfig>): StoreTab['_reloadState'] {
  return shouldCaptureTerminalReloadState(tab, config)
    ? getTerminalRef(tab.id)?.getReloadState?.()
    : undefined
}

// The native Windows client runs independently. Processing would launch
// a second mstsc instance when the replacement tab mounts.
export function reopenedStatus (tab: StoreTab) {
  return isNativeRdpTab(tab) ? statusMap.default : statusMap.processing
}

// Check at drop time, before loading the move code, and again after any
// wait. A short command can finish while a new chunk or window loads.
export function canMoveDuringCommands (tabId: string) {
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

  getTabs (): StoreTab[] {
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

  setTabs (list: StoreTab[]) {
    window.store.tabs = list
  },

  delTab (id: string) {
    return window.store.removeTabs({ id })
  },

  confirmClosing (getClosing: () => readonly StoreTab[], onOk: () => void) {
    // Connections, transfers and IPC can change the list behind the dialog.
    // Only ask again if the action would now end an unlisted session.
    function check (confirmed = new Set<string>()): void {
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
  closeTabs (closing: readonly Pick<StoreTab, 'id'>[], nextId?: string) {
    const { store } = window
    const ids = new Set(closing.map(t => t.id))
    // Keep the original display order, but skip tabs that ended while asking.
    const getClosing = () => {
      const live = new Map(store.tabs.map(tab => [tab.id, tab]))
      return Array.from(ids, id => live.get(id)).filter(tab => tab !== undefined)
    }
    store.confirmClosing(getClosing, () => {
      const next = store.tabs.find(t => t.id === nextId)
      if (next) {
        for (const key of ['activeTabId', `activeTabId${next.batch}`] as const) {
          const active = store[key]
          if (active !== undefined && ids.has(active)) store[key] = next.id
        }
      }
      store.removeTabs(t => ids.has(t.id))
    })
  },

  closeTab (id: string) {
    const { store } = window
    store.closeTabs(store.tabs.filter(t => t.id === id))
  },

  closeTabsRight (id: string) {
    const { store } = window
    const target = store.tabs.find(t => t.id === id)
    if (!target) return
    const pane = store.tabs.filter(t => t.batch === target.batch)
    const tabs = tabsInDisplayOrder(pane, store.isMobile)
    const index = tabs.findIndex(t => t.id === id)
    store.closeTabs(tabs.slice(index + 1), id)
  },

  reloadTab (tabId?: string): StoreTab | undefined {
    const { store } = window
    if (tabId === undefined) tabId = store.activeTabId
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

    const newTab = reopenTab(oldTab, {
      tabCount: store.nextTabCount(),
      id: generate(),
      status: reopenedStatus(oldTab)
    }, reloadState)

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
    const batchProp = `activeTabId${oldBatch}` as const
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

  duplicateTab (tabId: string, reuseConnection = false) {
    const { store } = window
    const { tabs } = store

    // Find the target tab and its index
    const targetIndex = tabs.findIndex(t => t.id === tabId)
    if (targetIndex === -1) {
      return
    }

    const sourceTab = tabs[targetIndex]
    const source = reuseConnection && getTerminalRef(tabId)?.sshShareToken
    if (reuseConnection && !source) return
    const sessionState = !reuseConnection && captureSshSessionState(sourceTab, store.config)
    const clone: StoreTab = deepCopy(sourceTab)
    const duplicatedTab = reopenTab(clone, {
      id: generate(),
      tabCount: store.nextTabCount(),
      status: reopenedStatus(sourceTab),
      isTransporting: undefined
    }, sessionState)

    // Insert the duplicated tab after the source tab
    tabs.splice(targetIndex + 1, 0, duplicatedTab)
    if (reuseConnection) sharedSshRequests.set(tabs[targetIndex + 1], { pid: tabId, token: source })
    store.updateHistory(duplicatedTab)

    // Set the duplicated tab as current
    store.activeTabId = duplicatedTab.id
    store[`activeTabId${sourceTab.batch}`] = duplicatedTab.id
    publishTabEvent('tabOpen', duplicatedTab)
  },

  moveTabToNewWindow (tabId: string, position?: MovePosition): Promise<boolean> {
    return window.store.moveTabToWindow(tabId, null, position)
  },

  async moveTabToWindow (tabId: string, ticket: string | null, position?: MovePosition): Promise<boolean> {
    try {
      if (!canMoveDuringCommands(tabId)) return ticket ? window.pre.runGlobalAsync('offerTab', ticket, null) : false
      const { default: move } = await import('./tab-move')
      return move(tabId, ticket, position)
    } catch (err) {
      window.store.onError(err)
      return ticket ? window.pre.runGlobalAsync('offerTab', ticket, null) : false
    }
  },

  async receiveTab ({ ticket, tab, snapshot }: TabOffer, batch: number, targetId?: string, after?: boolean): Promise<boolean> {
    const { store, pre } = window
    const reject = async () => {
      await pre.runGlobalAsync('claimTab', ticket, false)
      return false
    }
    if (store.tabs.some(t => t.id === tab.id)) return reject()
    if (!snapshot && !await pre.runGlobalAsync('claimTab', ticket, true)) return false
    const anchor = store.tabs.findIndex(t => t.id === targetId && t.batch === batch)
    const index = anchor < 0 ? undefined : anchor + Number(!!after)
    const id = store.addTab(tab, index, batch, snapshot && { ticket, snapshot })
    if (!id && snapshot) return reject()
    store.focus()
    return !!id
  },

  // only toggles the flag: the tabs bar renders pinned tabs first,
  // store.tabs order itself is never changed by pinning
  pinTab (tabId: string, isPinned = true) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab || Boolean(tab.isPinned) === isPinned) {
      return
    }
    tab.isPinned = isPinned
  },

  closeOtherTabs (id: string) {
    const { store } = window
    const { tabs } = store
    const targetTab = tabs.find(t => t.id === id)
    if (!targetTab) {
      return
    }
    store.closeTabs(tabs.filter(t => t.id !== id && t.batch === targetTab.batch), id)
  },

  removeTabs (condition: Partial<StoreTab> | ((tab: StoreTab, index: number) => boolean)) {
    const { tabs } = window.store
    const removedIds: string[] = []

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
      const recording = window.store.qmRecording
      if (recording && removedIds.includes(recording.tabId)) {
        window.store.stopQuickCommandRecording()
      }
    }
  },

  fixCurrentTabIds (remainingTabs: readonly StoreTab[], removedIds: readonly string[]) {
    const store = window.store
    const removedSet = new Set(removedIds)
    const batchFirstTabs: Partial<Record<number, StoreTab>> = {}
    const currentIdNeedFix = removedSet.has(store.activeTabId)
    // Find the newest tab per pane in one pass, keeping the first on ties.
    for (const tab of remainingTabs) {
      const first = batchFirstTabs[tab.batch]
      if (!first || tab.tabCount > first.tabCount) batchFirstTabs[tab.batch] = tab
    }

    // Moving the only tab in a pane leaves that pane empty. Never point
    // it at a tab in a different pane, or route keys to the departed tab.
    const count = paneCount(store.layout)
    for (let batch = 0; batch < count; batch++) {
      const key = `activeTabId${batch}` as const
      const current = store[key]
      if (!current || removedSet.has(current)) store[key] = batchFirstTabs[batch]?.id || ''
    }
    if (currentIdNeedFix) {
      const batch = batchFirstTabs[store.currentLayoutBatch]
        ? store.currentLayoutBatch
        : remainingTabs[0]?.batch
      if (batch === undefined) store.activeTabId = ''
      else store.clickTab(store[`activeTabId${batch}`] || '', batch)
    }
    store.focus()
  },

  initFirstTab (batch?: number) {
    const { store } = window
    if (batch !== undefined) {
      store.addTab(undefined, undefined, batch)
      return
    }
    const { layout } = store
    const batchCount = paneCount(layout)
    for (let i = 0; i < batchCount; i++) {
      store.addTab(undefined, undefined, i)
    }
  },

  updateTab (id: DataId, update: Partial<StoreTab>) {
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

  clickTab (id: string, batch: number) {
    const { store } = window

    // Update current batch
    store.currentLayoutBatch = batch

    // Update current tab id
    store.activeTabId = id

    // Update batch-specific current tab id
    store[`activeTabId${batch}`] = id
  },

  addTab (input?: TabInput, index?: number, batch?: number | string, move?: PendingTabMove): string | undefined {
    const isFreshTab = input === undefined
    const newTab: TabInput = isFreshTab ? newTerm() : input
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
    let batchNum = Number(batch ?? newTab.batch ?? window.openTabBatch ?? window.store.currentLayoutBatch)
    const maxBatch = paneCount(store.layout)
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
    // All required fields are now present. Keep the original object so
    // callers can observe the assigned identity and pane.
    const tab = newTab as StoreTab
    const insert = typeof index === 'number' && index >= 0 && index <= tabs.length
    const slot = insert ? Math.trunc(index) : tabs.length
    if (insert) tabs.splice(slot, 0, tab)
    else tabs.push(tab)
    store[`activeTabId${batchNum}`] = tab.id
    store.activeTabId = tab.id
    store.currentLayoutBatch = batchNum
    if (move) {
      // Keep transfer state on the managed tab, never in persisted data.
      pendingTabMoves.set(tabs[slot], move)
    } else {
      store.updateHistory(tab)
    }
    publishTabEvent('tabOpen', tab)
    return tab.id
  },

  ipcOpenTab (parsed: TabInput | ParsedQuickConnect | Endpoint): string | undefined {
    try {
      if (parsed.type === 'ssh' || parsed.connectionHoppings !== undefined) checkLaunchIdentity(parsed)
    } catch (error) {
      window.store.onError(error)
      return
    }
    const safeTab = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => !dangerousSessionFields.includes(key))
    )
    // IDs from a URL or command line may be numeric database keys.
    // Let addTab issue a session ID for anything but a string.
    if (typeof safeTab.id !== 'string') delete safeTab.id
    return window.store.addTab(safeTab)
  },

  clickBioTab (diff: 1 | -1) {
    const { store } = window
    const { tabs, activeTabId } = store

    // Find the current tab index and its batch
    const currentIndex = tabs.findIndex(t => t.id === activeTabId)

    if (currentIndex === -1) {
      return // Current tab not found, do nothing
    }

    const currentBatch = tabs[currentIndex].batch

    // Function to find the next valid tab index
    const findNextTabIndex = (startIndex: number, direction: number) => {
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

  changeActiveTabId (id: string) {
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

  updateHistory (tab: StoreTab) {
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
    const index = history.findIndex(d => {
      if (!d.id || !d.tab) return false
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
      const copiedTab: Partial<StoreTab> = deepCopy(tab)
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

  remoteList (tabId: string) {
    const sftp = getSftpRef(tabId)
    if (sftp) {
      sftp.remoteListDebounce()
    }
  },

  localList (tabId: string) {
    const sftp = getSftpRef(tabId)
    if (sftp) {
      sftp.localListDebounce()
    }
  }
}
