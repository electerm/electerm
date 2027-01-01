import { getTerminalRef } from '../components/common/ref.js'
import { isTerminalMoving } from './quick-command.js'

// Reflect MCP activity on the tab title via tab.mcpStatus
// (rendered as [running]/[waiting]/[done]/[error] by create-title.jsx).

const mcpStatusTimers = new Map()

function findMcpTab (tabId) {
  return window.store.tabs.find(t => t.id === tabId)
}

export function setTabMcpStatus (tabId, status) {
  const tab = findMcpTab(tabId)
  if (!tab) {
    return
  }
  const timer = mcpStatusTimers.get(tabId)
  if (timer) {
    clearTimeout(timer)
    mcpStatusTimers.delete(tabId)
  }
  tab.mcpStatus = status
}

// Set a status that auto-clears after clearDelay ms (clearDelay 0 = keep
// until the next status change). The clear only applies if the status
// has not been replaced in the meantime.
export function setTabMcpStatusAuto (tabId, status, clearDelay = 6000) {
  setTabMcpStatus(tabId, status)
  if (!clearDelay) {
    return
  }
  mcpStatusTimers.set(tabId, setTimeout(() => {
    mcpStatusTimers.delete(tabId)
    const tab = findMcpTab(tabId)
    if (tab && tab.mcpStatus === status) {
      tab.mcpStatus = ''
    }
  }, clearDelay))
}

// A departing tab can still have a renderer ref. Reject before reporting
// success, tracking a background task or polling for a PTY sentinel.
export function currentTerminal (tabId) {
  if (!tabId) throw new Error('No active terminal')
  const tab = findMcpTab(tabId)
  if (!tab) throw new Error(`Tab not found: ${tabId}`)
  const term = getTerminalRef(tabId)
  if (isTerminalMoving(tabId, term)) {
    throw new Error('The terminal tab is moving. Retry in its current window.')
  }
  return { tab, term }
}

export function requireWritable (term) {
  const addon = term?.attachAddon
  if (!term?.term || !addon || addon.disposed || addon.socket?.readyState !== 1 || addon.socket.attached === false) {
    throw new Error('Terminal not connected')
  }
}

// These operations need the originating window's refs.
// Track each call separately: execute can nest PTY polling on the same tab.
const activeOperations = new Set()

export function hasMcpTerminalActivity (tabId) {
  for (const { tab } of activeOperations) {
    if (tab.id === tabId) return true
  }
  return false
}

export function withTerminalActivity (run) {
  return async args => {
    const target = currentTerminal(args.tabId || window.store.activeTabId)
    activeOperations.add(target)
    try {
      return await run(args, target)
    } finally {
      activeOperations.delete(target)
    }
  }
}
