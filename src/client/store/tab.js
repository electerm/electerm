/**
 * tabs related functions
 */

import { isEqual } from 'lodash-es'
import {
  splitConfig,
  layoutLsKey,
  statusMap,
  paneMap,
  remoteDesktopTypes,
  terminalFtpType,
  terminalRemoteType,
  terminalWebType,
  maxHistory
} from '../common/constants'
import { refs, refsStatic, sharedSshRequests, pendingTabMoves } from '../components/common/ref'
import message from '../components/common/message'
import Modal from '../components/common/modal'
import { notifyNodePtyUnavailable } from '../common/node-pty-notification'
import * as ls from '../common/safe-local-storage'
import deepCopy from 'json-deep-copy'
import generate from '../common/id-with-stamp'
import uid from '../common/uid'
import wait from '../common/wait'
import newTerm, { updateCount } from '../common/new-terminal.js'
import { action } from 'manate'
import { shouldCaptureTerminalReloadState } from '../components/terminal/ssh-reload-state.js'
import dangerousSessionFields from '../common/dangerous-session-fields'
import { distributeTabsEvenly } from '../common/distribute-tabs'
import { isNativeRdpTab } from '../components/rdp/native-rdp.js'
import { publishTabEvent } from '../common/widget-tab-events'
import { bellAttention, bellNotifyAllowed } from '../common/tab-bell'
import { showDesktopNotification } from '../common/desktop-notification'
import createTitle from '../common/create-title'
import { isTabInUse } from '../common/tab-in-use'
import { tabsInDisplayOrder } from '../common/tab-order'
import confirmCloseTabs from '../components/tabs/confirm-close-tabs'
import { offeredTabs, transferTabs } from './transfer-list'

function captureSshSessionState (tab, config) {
  return shouldCaptureTerminalReloadState(tab, config)
    ? refs.get(`term-${tab.id}`)?.getReloadState?.()
    : undefined
}

// The native Windows client runs independently. Processing would launch
// a second mstsc instance when the replacement tab mounts.
function reopenedStatus (tab) {
  return isNativeRdpTab(tab) ? statusMap.default : statusMap.processing
}

function confirmTabMove (tab, reconnect, editing) {
  const warnings = []
  if (tab.type === terminalWebType) warnings.push('Moving this tab reopens its original URL. Unsaved changes and page navigation will be lost.')
  if (reconnect) warnings.push('Moving this tab will disconnect the current session and reconnect in the other window.')
  if (editing) warnings.push('Moving this tab stops syncing files opened in external editors. Save and close those files first, then reopen them in the new window.')
  return new Promise(resolve => {
    Modal.confirm({
      title: createTitle(tab),
      nativeDialog: true,
      focusCancel: true,
      content: warnings.join(' '),
      okText: reconnect ? 'Reconnect' : 'Move tab',
      cancelText: window.translate('cancel'),
      onOk: () => resolve(true),
      onCancel: () => resolve(false)
    })
  })
}

export default Store => {
  Store.prototype.nextTabCount = function () {
    return updateCount()
  }

  Store.prototype.getTabs = function () {
    return window.store.tabs
  }

  Store.prototype.updateTabsStatus = function () {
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
  }

  Store.prototype.setTabs = function (list) {
    window.store.tabs = list
  }

  Store.prototype.delTab = function (id) {
    return window.store.removeTabs({ id })
  }

  Store.prototype.confirmClosing = function (getClosing, onOk) {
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
  }

  // The tab bar, session list, shortcuts and stopped-session overlay close tabs
  // through here. Tabs that end by themselves or are closed by a program (shell
  // exit, "exit gracefully", move to another window, MCP, widgets) use delTab,
  // which never asks.
  // `nextId` is the tab to show when the active one is closed.
  Store.prototype.closeTabs = function (closing, nextId) {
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
  }

  Store.prototype.closeTab = function (id) {
    const { store } = window
    store.closeTabs(store.tabs.filter(t => t.id === id))
  }

  Store.prototype.closeTabsRight = function (id) {
    const { store } = window
    const target = store.tabs.find(t => t.id === id)
    if (!target) return
    const pane = store.tabs.filter(t => t.batch === target.batch)
    const tabs = tabsInDisplayOrder(pane, store.isMobile)
    const index = tabs.findIndex(t => t.id === id)
    store.closeTabs(tabs.slice(index + 1), id)
  }

  Store.prototype.reloadTab = function (tabId = window.store.activeTabId) {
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
  }

  Store.prototype.reloadAllTabs = function () {
    const { store } = window
    const { tabs } = store
    // Reload all tabs with a small delay between each to avoid conflicts
    tabs.forEach((tab, index) => {
      setTimeout(() => {
        store.reloadTab(tab.id)
      }, index * 100) // 100ms delay between each reload
    })
  }

  Store.prototype.duplicateTab = function (tabId, reuseConnection = false) {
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
  }

  const movingTabs = new Set()
  Store.prototype.moveTabToNewWindow = function (tabId, position) {
    return window.store.moveTabToWindow(tabId, null, position)
  }

  Store.prototype.moveTabToWindow = async function (tabId, ticket, position) {
    const { store, pre } = window
    const source = store.tabs.find(tab => tab.id === tabId)
    const cancel = () => ticket ? pre.runGlobalAsync('offerTab', ticket, null) : false
    if (!source || movingTabs.has(tabId) || pendingTabMoves.has(source)) return cancel()

    const remoteEditors = () => refs.get('sftp-' + tabId)?.remoteEditors
    const canMove = () => {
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
      // WebRTC peers and active file transfers have renderer-local state.
      if (refs.get('remote-viewer-' + tabId)) {
        message.warning('Disconnect Electerm Remote before moving this tab to another window.')
        return false
      }
      const term = refs.get('term-' + tabId)
      // A paused view can be the last copy of lines already scrolled out
      // of the live terminal. Keep that view and its selection intact.
      if (term?.isViewPaused()) {
        message.warning('Resume the paused terminal view before moving this tab.')
        return false
      }
      // The selected files already belong to this renderer while it waits
      // for the remote command to start the transfer handshake.
      const clients = [term?.zmodemClient, term?.trzszClient, term?.xmodemClient]
      if (term?.invalidateImagePaste || store.fileTransfers.some(t => transferTabs(t).includes(tabId)) ||
          clients.some(c => c?.isActive || c?.pendingMcpSelection)) {
        message.warning('Wait for file transfers to finish before moving this tab.')
        return false
      }
      return store.tabs.includes(source)
    }
    let socket
    let editors
    let moved = false
    movingTabs.add(tabId)
    try {
      // A fresh tab can still be negotiating login or running a startup
      // script. Never open a second connection or discard its queued input.
      const starting = () => {
        const term = refs.get('term-' + tabId)
        return term && !term.state.sessionStopped && !term.state.terminalError &&
          (term.state.loading || term.startupQueue.running || term.startupQueue.queue.length)
      }
      for (let i = 0; i < 40 && starting(); i++) await wait(50)
      if (starting()) {
        message.warning('Wait for terminal startup to finish before moving this tab.')
        return cancel()
      }
      if (!canMove()) return cancel()
      // These viewers cannot detach from their renderer. Ask before ending
      // a live connection, including one that finishes login during the drag.
      const needsReconnect = () => (remoteDesktopTypes.has(source.type) || source.type === terminalFtpType) &&
        isTabInUse(source)
      const reconnect = needsReconnect()
      editors = remoteEditors()
      const editing = editors?.hasEdits()
      editors?.setMoving(true)
      const confirm = reconnect || editing || source.type === terminalWebType
      if (confirm) {
        if (ticket && !await pre.runGlobalAsync('setTabMoveConfirming', ticket, true)) return cancel()
        if (!await confirmTabMove(source, reconnect, editing)) return cancel()
        if (ticket && !await pre.runGlobalAsync('setTabMoveConfirming', ticket, false)) return cancel()
        if (!canMove()) return cancel()
      }
      if (!ticket) {
        ticket = await pre.runGlobalAsync('moveTabToNewWindow', position)
        // Login can take arbitrarily long. Keep typing and receiving output
        // in the original window until the destination actually asks for it.
        if (!ticket || !canMove() || starting() || (!reconnect && needsReconnect())) return cancel()
      }
      const term = refs.get('term-' + tabId)
      const endpoint = term?.sessionEndpoint
      const live = endpoint?.attachToken && (source.enableSsh === false || term.socket?.readyState === WebSocket.OPEN)
      if (live && source.enableSsh !== false) {
        if (!term.attachAddon) return cancel()
        // Flush held input and finish the current character or ANSI command
        // before suspending. Recheck after draining data already in flight.
        for (let i = 0; i < 40 && term.attachAddon && !term.attachAddon.canSuspendForMove(); i++) await wait(50)
        const ready = () => {
          if (!canMove() || !term.attachAddon || term.sessionEndpoint !== endpoint) return false
          if (term.attachAddon.canSuspendForMove()) return true
          message.warning('The terminal is still processing input or output. Try moving the tab again.')
          return false
        }
        if (!ready()) return cancel()
        socket = term.socket
        if (!await socket.suspendForMove() || !ready()) return cancel()
      }
      // Login or draining the terminal may have given a new editor time to
      // open. Never retire an unconfirmed watcher, even for a file-only tab.
      if (editors !== remoteEditors()) {
        editors?.setMoving(false)
        editors = remoteEditors()
        if (editors?.hasEdits()) {
          message.warning('An external editor opened during the move. Try moving this tab again.')
          return cancel()
        }
        editors?.setMoving(true)
      }
      const tab = deepCopy(source)
      delete tab._reloadState
      delete tab.isTransporting
      // The source window owns the timer for transient command badges.
      delete tab.mcpStatus
      tab.status = reopenedStatus(source)
      const offer = { tab }
      if (live) {
        offer.endpoint = endpoint
        offer.snapshot = term.getMoveSnapshot()
        offer.snapshot.backgroundTasks = store.getMcpBackgroundTasks(tabId)
      } else {
        // A stopped terminal or a renderer-owned viewer has no live port.
        tab.id = generate()
        const state = captureSshSessionState(source, store.config)
        if (state) tab._reloadState = state
      }
      offeredTabs.add(tabId)
      moved = await pre.runGlobalAsync('offerTab', ticket, offer)
      if (!moved && confirm) message.warning('The tab could not be moved. The original session is still open.')
      if (moved) socket?.finishMove(true)
      if (moved && live) store.releaseMcpBackgroundTasks(tabId)
      if (moved && store.tabs.includes(source) && !refs.get('remote-viewer-' + tabId)) {
        // An SFTP-only tab's lifetime now belongs to the receiving window.
        if (live) term.fileSessionLifetime = null
        store.delTab(tabId)
      }
      return !!moved
    } catch (err) {
      store.onError(err)
      return cancel()
    } finally {
      offeredTabs.delete(tabId)
      if (!moved) editors?.setMoving(false)
      if (!moved) socket?.finishMove(false)
      movingTabs.delete(tabId)
    }
  }

  Store.prototype.receiveTab = async function ({ ticket, tab, snapshot }, batch, targetId, after) {
    const { store, pre } = window
    if (store.tabs.some(t => t.id === tab.id)) return pre.runGlobalAsync('claimTab', ticket, false)
    if (!snapshot && !await pre.runGlobalAsync('claimTab', ticket, true)) return false
    const anchor = store.tabs.findIndex(t => t.id === targetId && t.batch === batch)
    const index = anchor < 0 ? undefined : anchor + Number(!!after)
    const id = store.addTab(tab, index, batch, snapshot && { ticket, snapshot })
    if (!id && snapshot) return pre.runGlobalAsync('claimTab', ticket, false)
    store.focus()
    return !!id
  }

  // only toggles the flag: the tabs bar renders pinned tabs first,
  // store.tabs order itself is never changed by pinning
  Store.prototype.pinTab = function (tabId, isPinned = true) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab || Boolean(tab.isPinned) === isPinned) {
      return
    }
    tab.isPinned = isPinned
  }

  Store.prototype.closeOtherTabs = function (id) {
    const { store } = window
    const { tabs } = store
    const targetTab = tabs.find(t => t.id === id)
    if (!targetTab) {
      return
    }
    store.closeTabs(tabs.filter(t => t.id !== id && t.batch === targetTab.batch), id)
  }

  Store.prototype.removeTabs = function (condition) {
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
  }

  Store.prototype.fixCurrentTabIds = function (remainingTabs, removedIds) {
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
  }

  Store.prototype.initFirstTab = function (batch) {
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
  }

  Store.prototype.updateTab = function (id, update) {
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
  }

  Store.prototype.clickTab = function (id, batch) {
    const { store } = window

    // Update current batch
    store.currentLayoutBatch = batch

    // Update current tab id
    store.activeTabId = id

    // Update batch-specific current tab id
    store[`activeTabId${batch}`] = id
  }

  Store.prototype.addTab = function (newTab, index, batch, move) {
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
  }

  Store.prototype.ipcOpenTab = function (parsed) {
    const safeTab = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => !dangerousSessionFields.includes(key))
    )
    return window.store.addTab(safeTab)
  }

  Store.prototype.clickBioTab = function (diff) {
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
  }

  Store.prototype.cloneToNextLayout = function (tab = window.store.currentTab) {
    if (!tab) {
      return
    }
    const { store } = window
    const defaultStatus = statusMap.processing
    const { layout, currentLayoutBatch } = store
    const ntb = deepCopy(tab)
    const sessionState = captureSshSessionState(tab, store.config)
    Object.assign(ntb, {
      id: generate(),
      status: defaultStatus,
      isTransporting: undefined,
      pane: paneMap.terminal
    })
    delete ntb._reloadState
    if (sessionState) {
      ntb._reloadState = sessionState
    }
    let maxBatch = splitConfig[layout].children
    if (maxBatch < 2) {
      maxBatch = 2
    }
    ntb.batch = (currentLayoutBatch + 1) % maxBatch
    if (layout === 'c1') {
      store.setLayout('c2', false)
    }
    const newId = store.addTab(ntb)
    // a clone is an internal copy: restore the auto-placeholder flag addTab stripped
    if (tab.autoTitle) {
      store.updateTab(newId, { autoTitle: true })
    }
  }

  // Spread tabs over the panes of a layout with more panes.
  // Only used when leaving the single layout: once more than one pane is on
  // screen the arrangement is the user's, and is left alone.
  Store.prototype.distributeTabs = function (newCount) {
    const { store } = window
    const { tabs } = store
    if (tabs.length < 2) {
      return
    }
    // contiguous chunks keep the tab order: [A B C D E] -> [A B] [C D] [E]
    const batches = distributeTabsEvenly(tabs.length, newCount)
    tabs.forEach((t, i) => {
      t.batch = batches[i]
    })
  }

  // make sure every pane has a valid active tab
  Store.prototype.fixActiveTabIds = function (count) {
    const { store } = window
    for (let b = 0; b < count; b++) {
      const inBatch = store.tabs.filter(t => t.batch === b)
      const key = `activeTabId${b}`
      if (!inBatch.some(t => t.id === store[key])) {
        store[key] = inBatch.length ? inBatch[0].id : ''
      }
    }
    const active = store.tabs.find(t => t.id === store.activeTabId)
    if (active) {
      store[`activeTabId${active.batch}`] = active.id
      store.currentLayoutBatch = active.batch
    }
  }

  Store.prototype.setLayout = function (layout, redistribute = true) {
    const { store } = window
    const prevLayout = store.layout
    const { activeTabId } = store

    // If layout hasn't changed, do nothing
    if (prevLayout === layout) {
      return store.focus()
    }

    // Update layout related properties
    store.prevLayout = prevLayout
    ls.setItem(layoutLsKey, layout)
    store.layout = layout

    // Get the number of batches in new and previous layouts
    const newBatchCount = splitConfig[layout].children
    const prevBatchCount = prevLayout ? splitConfig[prevLayout].children : 0

    // If new layout has fewer batches, we need to adjust tabs
    if (newBatchCount < prevBatchCount) {
      const nb = newBatchCount - 1
      // Directly modify tabs that exceed the new batch count
      for (let i = 0; i < store.tabs.length; i++) {
        const tab = store.tabs[i]
        if (tab.batch >= newBatchCount) {
          store.tabs[i].batch = nb
          if (tab.id === activeTabId) {
            store[`activeTabId${nb}`] = activeTabId
          }
        }
      }

      // Adjust currentLayoutBatch if needed
      if (store.currentLayoutBatch >= newBatchCount) {
        store.currentLayoutBatch = newBatchCount - 1
      }
    } else if (
      redistribute &&
      store.config.autoDistributeTabsWhenLayoutChange &&
      prevBatchCount === 1 &&
      newBatchCount > 1
    ) {
      // leaving the single layout: hand the tabs out evenly
      store.distributeTabs(newBatchCount)
      store.fixActiveTabIds(newBatchCount)
    }
    store.focus()
  }

  Store.prototype.changeActiveTabId = function (id) {
    const { store } = window
    const { tabs } = store
    const tab = tabs.find(t => t.id === id)
    if (!tab) {
      return
    }
    store.activeTabId = id
    store[`activeTabId${tab.batch}`] = id
    store.focus()
  }

  Store.prototype.updateHistory = function (tab) {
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
  }

  Store.prototype.updateBatchInputSelectedTabIds = function () {
    const { store } = window
    if (!store._batchInputSelectedTabIds.has(store.activeTabId)) {
      store._batchInputSelectedTabIds = new Set([store.activeTabId])
    }
  }

  Store.prototype.onSelectBatchInputSelectedTabId = action(function (id) {
    const { store } = window
    const { _batchInputSelectedTabIds } = store
    if (_batchInputSelectedTabIds.has(id)) {
      _batchInputSelectedTabIds.delete(id)
    } else {
      _batchInputSelectedTabIds.add(id)
    }
    if (_batchInputSelectedTabIds.size === 0) {
      _batchInputSelectedTabIds.add(store.activeTabId)
    }
  })

  Store.prototype.filterBatchInputSelectedTabIds = action(function () {
    const { store } = window
    const { _batchInputSelectedTabIds, tabs } = store
    const validTabIds = new Set(tabs.map(tab => tab.id))

    // Filter out invalid tab IDs
    for (const id of _batchInputSelectedTabIds) {
      if (!validTabIds.has(id)) {
        _batchInputSelectedTabIds.delete(id)
      }
    }

    // If no valid tabs are selected, add the active tab
    if (_batchInputSelectedTabIds.size === 0) {
      _batchInputSelectedTabIds.add(store.activeTabId)
    }
  })

  Store.prototype.selectAllBatchInputTabs = function () {
    const { store } = window
    const { tabs } = store
    store._batchInputSelectedTabIds = new Set(tabs.map(tab => tab.id))
  }

  Store.prototype.selectNoneBatchInputTabs = action(function () {
    const { store } = window
    store._batchInputSelectedTabIds.clear()
    // Ensure at least the active tab is selected
    store._batchInputSelectedTabIds.add(store.activeTabId)
  })

  // The header can remount during a layout change. Keep its lock and the
  // four-second activity signal read by MCP with the live session instead.
  Store.prototype.notifyTabOnData = function (tabId, at = Date.now()) {
    const { tabActivity, tabs } = window.store
    const current = tabActivity.get(tabId)
    const remaining = at + 4000 - Date.now()
    if (remaining <= 0 || current?.type === 'password' || !tabs.some(t => t.id === tabId)) return
    clearTimeout(current?.timer)
    const timer = setTimeout(() => tabActivity.delete(tabId), remaining)
    tabActivity.set(tabId, { type: 'feed', timer, at })
  }

  // The terminal in a tab rang the bell (BEL) or sent a notification message
  // (OSC 9, OSC 777). Shows a bell icon on the tab when it is not shown and, if
  // the terminalBell setting asks for it, a desktop notification when electerm
  // is not focused; clicking the notification brings the window back on that
  // tab.
  Store.prototype.notifyTabBell = function (tabId, message = '') {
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
  }

  Store.prototype.notifyTabPasswordPrompt = function (tabId) {
    const { tabActivity, tabs } = window.store
    if (!tabs.some(t => t.id === tabId)) return
    clearTimeout(tabActivity.get(tabId)?.timer)
    tabActivity.set(tabId, { type: 'password' })
  }

  Store.prototype.clearTabPasswordPrompt = function (tabId) {
    const { tabActivity } = window.store
    if (tabActivity.get(tabId)?.type === 'password') tabActivity.delete(tabId)
  }

  Store.prototype.remoteList = function (tabId) {
    const sftp = refs.get('sftp-' + tabId)
    if (sftp) {
      sftp.remoteListDebounce()
    }
  }

  Store.prototype.localList = function (tabId) {
    const sftp = refs.get('sftp-' + tabId)
    if (sftp) {
      sftp.localListDebounce()
    }
  }
}

// Electron prepends the origin to the tag. Windows rejects the resulting
// toast ID above 64 characters. Tab numbers are unique within one window.
const bellTagPrefix = 'bell-' + uid() + '-'

// createTitle masks the host when hideIP is on. The tab title comes first, so
// a message cannot pass for one from another tab.
function showBellNotification (tab, message) {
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
