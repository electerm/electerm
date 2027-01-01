import { getTerminalRef } from '../components/common/ref.ts'
import { isTerminalMoving } from './quick-command.ts'
import type { TerminalMetadata } from '../components/terminal/terminal-context'
import type { Terminal } from '@xterm/xterm'
import type { StoreTab } from './init-state'

// Share the move checks and command interface with quick commands.
export type McpTerminalRef = TerminalMetadata & NonNullable<Parameters<typeof isTerminalMoving>[1]> & {
  term?: Pick<Terminal, 'buffer' | 'getSelection'> | null
  attachAddon?: { socket?: { readyState: number } | null } | null
  state?: { loading?: boolean, sessionStopped?: boolean }
  isSsh(): boolean
  getKeepalive?(): boolean
  setKeepalive?(enabled: boolean): boolean
}

export const getMcpTerminalRef: (tabId: string) => McpTerminalRef | undefined = getTerminalRef

// Reflect MCP activity on the tab title via tab.mcpStatus
// (rendered as [running]/[waiting]/[done]/[error] by create-title.jsx).

type McpStatus = '' | 'running' | 'waiting' | 'done' | 'error'
const mcpStatusTimers = new Map<string, ReturnType<typeof setTimeout>>()

function findMcpTab (tabId: string): StoreTab | undefined {
  return window.store.tabs.find(t => t.id === tabId)
}

export function setTabMcpStatus (tabId: string, status: McpStatus) {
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
export function setTabMcpStatusAuto (tabId: string, status: McpStatus, clearDelay = 6000) {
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

interface TerminalTarget {
  tab: StoreTab
  term: McpTerminalRef | undefined
}

// A departing tab can still have a renderer ref. Reject before reporting
// success, tracking a background task or polling for a PTY sentinel.
export function currentTerminal (tabId: string): TerminalTarget {
  if (!tabId) throw new Error('No active terminal')
  const tab = findMcpTab(tabId)
  if (!tab) throw new Error(`Tab not found: ${tabId}`)
  const term = getMcpTerminalRef(tabId)
  if (isTerminalMoving(tabId, term)) {
    throw new Error('The terminal tab is moving. Retry in its current window.')
  }
  return { tab, term }
}

type WritableTerminal = McpTerminalRef & {
  [K in 'term' | 'attachAddon']-?: NonNullable<McpTerminalRef[K]>
}

export function requireWritable (term: McpTerminalRef | undefined): asserts term is WritableTerminal {
  const addon = term?.attachAddon
  if (!term?.term || !addon || addon.disposed || addon.socket?.readyState !== 1 || addon.socket.attached === false) {
    throw new Error('Terminal not connected')
  }
}

// These operations need the originating window's refs.
// Track each call separately: execute can nest PTY polling on the same tab.
const activeOperations = new Set<TerminalTarget>()

export function hasMcpTerminalActivity (tabId: string) {
  for (const { tab } of activeOperations) {
    if (tab.id === tabId) return true
  }
  return false
}

export function withTerminalActivity<Args extends { tabId?: string }, Result> (
  run: (args: Args, target: TerminalTarget) => Promise<Result>
) {
  return async (args: Args) => {
    const target = currentTerminal(args.tabId || window.store.activeTabId)
    activeOperations.add(target)
    try {
      return await run(args, target)
    } finally {
      activeOperations.delete(target)
    }
  }
}
