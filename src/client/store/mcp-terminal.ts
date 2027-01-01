import { isWin, isMac } from '../common/platform.ts'
import { getTerminalContext } from '../components/terminal/terminal-context.js'
import type { StoreTab } from './init-state'
import {
  type McpTerminalRef,
  getMcpTerminalRef,
  currentTerminal,
  requireWritable,
  setTabMcpStatus,
  setTabMcpStatusAuto,
  hasMcpTerminalActivity,
  withTerminalActivity
} from './mcp-activity.ts'

interface TerminalContext {
  type: string
  platform: 'unknown' | 'win32' | 'darwin' | 'linux'
  shell: string
  shellSource: 'unknown' | 'session' | 'config' | 'startup'
  shellVersion: string | null
  cwd: string | null
  executionMode: 'exec' | 'pty' | 'unknown'
}

interface TerminalArgs {
  tabId?: string
}

interface OutputArgs extends TerminalArgs {
  lines?: number
}

interface WaitArgs extends OutputArgs {
  timeout?: number
  minWait?: number
}

type WaitResult = {
  tabId: string
  elapsed: number
  output: string
  lineCount: number
} & ({ timedOut: false } | { timedOut: true, message: string })

export function terminalContext (tab: StoreTab, term: McpTerminalRef | undefined) {
  const platform = window.et?.isWebApp ? 'unknown' : isWin ? 'win32' : isMac ? 'darwin' : 'linux'
  return getTerminalContext(tab, term, platform) as TerminalContext
}

export default {
  hasMcpTerminalActivity,

  mcpSendTerminalCommand (args: TerminalArgs & { command: string, inputOnly?: boolean }) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    const command = args.command

    if (!tabId) {
      throw new Error('No active terminal')
    }

    if (command === undefined || command === null) {
      throw new Error('No command provided')
    }

    const { term } = currentTerminal(tabId)
    requireWritable(term)
    term.runQuickCommand(command, args.inputOnly || false)
    // Show [running] on the tab; auto-clears if the caller never waits.
    setTabMcpStatusAuto(tabId, 'running', 15000)

    return {
      success: true as const,
      message: 'Command sent to terminal'
    }
  },

  mcpGetTerminalSelection (args: TerminalArgs) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId

    if (!tabId) {
      throw new Error('No active terminal')
    }

    const term = getMcpTerminalRef(tabId)
    if (!term || !term.term) {
      throw new Error('Terminal not found')
    }

    const selection = term.term.getSelection()

    return {
      selection: selection || '',
      tabId
    }
  },

  mcpGetTerminalOutput (args: OutputArgs) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    const lineCount = args.lines || 50

    if (!tabId) {
      throw new Error('No active terminal')
    }

    const term = getMcpTerminalRef(tabId)
    if (!term || !term.term) {
      throw new Error('Terminal not found')
    }

    const buffer = term.term.buffer.active
    if (!buffer) {
      throw new Error('Terminal buffer not available')
    }

    const cursorY = buffer.cursorY || 0
    const baseY = buffer.baseY || 0
    const totalLines = buffer.length || 0

    // Calculate the actual content range
    // baseY is the scroll offset, cursorY is cursor position in viewport
    const actualContentEnd = baseY + cursorY + 1
    const startLine = Math.max(0, actualContentEnd - lineCount)
    const endLine = Math.min(totalLines, actualContentEnd)
    const lines: string[] = []

    for (let i = startLine; i < endLine; i++) {
      const line = buffer.getLine(i)
      if (line) {
        const text = line.translateToString(true)
        lines.push(text)
      }
    }

    return {
      output: lines.join('\n'),
      lineCount: lines.length,
      cursorY,
      baseY,
      tabId
    }
  },

  mcpWaitForTerminalIdle: withTerminalActivity(async (args: WaitArgs, { tab }): Promise<WaitResult> => {
    const { store } = window
    const tabId = tab.id
    const timeout = Math.min(args.timeout || 30000, 120000)
    const pollInterval = 500
    const minWait = args.minWait !== undefined ? args.minWait : 1000
    const lineCountToFetch = args.lines || 50

    setTabMcpStatus(tabId, 'waiting')
    const start = Date.now()

    // Brief initial wait so the command has time to start producing output
    if (minWait > 0) {
      await new Promise(resolve => setTimeout(resolve, minWait))
    }

    const collectOutput = () => {
      const term = getMcpTerminalRef(tabId)
      if (!term || !term.term) return { output: '', lineCount: 0 }
      const buffer = term.term.buffer.active
      if (!buffer) return { output: '', lineCount: 0 }
      const cursorY = buffer.cursorY || 0
      const baseY = buffer.baseY || 0
      const totalLines = buffer.length || 0
      const actualContentEnd = baseY + cursorY + 1
      const startLine = Math.max(0, actualContentEnd - lineCountToFetch)
      const endLine = Math.min(totalLines, actualContentEnd)
      const lines: string[] = []
      for (let i = startLine; i < endLine; i++) {
        const line = buffer.getLine(i)
        if (line) lines.push(line.translateToString(true))
      }
      return { output: lines.join('\n'), lineCount: lines.length }
    }

    // A persistent unread mark does not count as terminal activity.
    while (Date.now() - start < timeout) {
      if (!store.tabActivity.has(tabId)) {
        const { output, lineCount } = collectOutput()
        setTabMcpStatusAuto(tabId, 'done')
        return {
          tabId,
          elapsed: Date.now() - start,
          timedOut: false,
          output,
          lineCount
        }
      }
      await new Promise(resolve => setTimeout(resolve, pollInterval))
    }

    // Timeout reached — return whatever is currently in the buffer.
    // The command is still producing output, so keep showing [running].
    setTabMcpStatus(tabId, 'running')
    const { output, lineCount } = collectOutput()
    return {
      tabId,
      elapsed: Date.now() - start,
      timedOut: true,
      message: `Terminal still active after ${timeout}ms`,
      output,
      lineCount
    }
  }),

  mcpGetTerminalStatus (args: TerminalArgs) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }

    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab) throw new Error(`Tab not found: ${tabId}`)
    const onData = store.tabActivity.get(tabId)?.type || ''
    const term = getMcpTerminalRef(tabId)

    let output = ''
    let lineCount = 0
    if (term && term.term) {
      const buffer = term.term.buffer.active
      if (buffer) {
        const lines: string[] = []
        const cursorY = buffer.cursorY || 0
        const baseY = buffer.baseY || 0
        const totalLines = buffer.length || 0
        const end = baseY + cursorY + 1
        const start = Math.max(0, end - 20)
        for (let i = start; i < Math.min(totalLines, end); i++) {
          const line = buffer.getLine(i)
          if (line) {
            lines.push(line.translateToString(true))
          }
        }
        output = lines.join('\n')
        lineCount = lines.length
      }
    }

    return {
      tabId,
      ...terminalContext(tab, term),
      isRunning: onData === 'feed',
      hasPasswordPrompt: onData === 'password',
      isIdle: !onData,
      // Read the live terminal when it is mounted (that is what actually
      // sends keepalives); fall back to the tab mirror for a tab whose
      // terminal has not been created yet.
      keepalive: term && typeof term.getKeepalive === 'function'
        ? term.getKeepalive()
        : !!(tab && tab.keepaliveEnabled),
      output,
      lineCount
    }
  },

  // Enable/disable the per-session keepalive — the same switch the heartbeat
  // icon in the session toolbar drives (attach-addon-custom._checkKeepalive
  // writes a newline to the PTY once the session has been idle, which resets
  // shell idle timers). This is what keeps a session alive during a long
  // SFTP transfer when nobody is typing into the terminal.
  mcpSetTerminalKeepalive (args: TerminalArgs & { enabled: boolean }) {
    const { store } = window
    const tabId = (args && args.tabId) || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }
    if (typeof (args && args.enabled) !== 'boolean') {
      throw new Error('enabled (boolean) is required')
    }

    const { tab, term } = currentTerminal(tabId)
    if (!term?.attachAddon || typeof term.setKeepalive !== 'function') {
      throw new Error(`Terminal not ready for tab "${tabId}"`)
    }

    const enabled = term.setKeepalive(args.enabled)
    // Mirror onto the tab so the toolbar heartbeat icon reflects an
    // MCP-driven change (the tab flag is what the icon renders).
    tab.keepaliveEnabled = enabled

    return {
      success: true as const,
      tabId,
      keepalive: enabled,
      message: enabled
        ? 'Session keepalive enabled'
        : 'Session keepalive disabled'
    }
  },

  mcpCancelTerminalCommand (args: TerminalArgs) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }

    const { term } = currentTerminal(tabId)
    requireWritable(term)
    term.attachAddon._sendData('\x03')
    return {
      success: true as const,
      message: 'Sent Ctrl+C to terminal',
      tabId
    }
  }
}
