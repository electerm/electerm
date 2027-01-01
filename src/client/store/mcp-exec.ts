import uid from '../common/uid.ts'
import { execCmd } from '../components/terminal/terminal-apis.js'
import {
  createPtyExecLine,
  createPtyExitMatcher
} from '../components/terminal/pty-exec-wrapper.js'
import { terminalContext } from './mcp-terminal.ts'
import {
  getMcpTerminalRef,
  requireWritable,
  setTabMcpStatus,
  setTabMcpStatusAuto,
  withTerminalActivity
} from './mcp-activity.ts'

interface ExecuteArgs {
  tabId?: string
  command: string
  timeoutMs?: number
  maxOutputBytes?: number
  mode?: 'exec' | 'pty'
}

interface PtyArgs {
  tabId?: string
  command: string
  timeoutMs: number
}

interface ExecOutput {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

interface CommandResult extends ExecOutput {
  stderrMerged: boolean
  durationMs: number
}

interface ExecuteResult extends CommandResult {
  mode: 'exec' | 'pty'
  truncated: boolean
  tabId: string
}

// Keep at most maxChars of a string, favoring the tail (most recent output).
function truncateTail (str: string, maxChars: number) {
  if (!str || !maxChars || str.length <= maxChars) {
    return { text: str || '', truncated: false }
  }
  return { text: str.slice(-maxChars), truncated: true }
}

// Read up to maxLines lines from the active terminal buffer.
function collectBufferLines (tabId: string, maxLines = 800) {
  const term = getMcpTerminalRef(tabId)
  if (!term || !term.term) return []
  const buffer = term.term.buffer.active
  if (!buffer) return []
  const cursorY = buffer.cursorY || 0
  const baseY = buffer.baseY || 0
  const totalLines = buffer.length || 0
  const end = Math.min(totalLines, baseY + cursorY + 1)
  const start = Math.max(0, end - maxLines)
  const lines: string[] = []
  for (let i = start; i < end; i++) {
    const line = buffer.getLine(i)
    // Trim empty cells left by a wide character wrapping early. An
    // explicit range preserves literal trailing spaces in xterm's buffer.
    const text = line ? line.translateToString(true, 0, line.length) : ''
    // A narrow pane can wrap even the completion marker across rows.
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines
}

export default {
  // PTY fallback for non-SSH tabs: wrap the command with unique begin/end
  // sentinels, then poll the terminal buffer for the end sentinel carrying
  // the exit code. stderr cannot be separated in a PTY — it is merged into
  // stdout and flagged via stderrMerged.
  mcpExecuteCommandPty: withTerminalActivity(async (args: PtyArgs, { tab, term }) => {
    const { command, timeoutMs } = args
    const tabId = tab.id
    requireWritable(term)
    const marker = `__ET_EXEC_${uid()}__`
    const startLine = `${marker}S`
    const { shell, platform } = terminalContext(tab, term)
    const wrapped = createPtyExecLine({
      command,
      marker,
      shell: shell === 'unknown' ? '' : shell,
      isWindows: platform === 'win32'
    })
    term.runQuickCommand(wrapped)

    const start = Date.now()
    const pollInterval = 300
    const readExitCode = createPtyExitMatcher(marker)

    while (Date.now() - start < timeoutMs) {
      // Read the buffer first: a session that ended can still hold the finished
      // command's output and its end sentinel, and that answer must win.
      const lines = collectBufferLines(tabId)
      let endIdx = -1
      let exitCode = null
      for (let i = lines.length - 1; i >= 0; i--) {
        const code = readExitCode(lines[i])
        if (code !== null) {
          endIdx = i
          exitCode = code
          break
        }
      }
      if (endIdx >= 0) {
        let startIdx = -1
        for (let i = endIdx - 1; i >= 0; i--) {
          if (lines[i].trim() === startLine) {
            startIdx = i
            break
          }
        }
        const outLines = lines.slice(startIdx + 1, endIdx)
        return {
          stdout: outLines.join('\n').replace(/\n+$/, ''),
          stderr: '',
          stderrMerged: true as const,
          exitCode,
          durationMs: Date.now() - start,
          timedOut: false
        }
      }
      // A command that ends the shell (`exit`) closes the tab or stops the
      // session, so the end sentinel is never coming. Report that instead of
      // polling a dead terminal for the rest of the timeout.
      const session = getMcpTerminalRef(tabId)
      if (!session || session.state?.sessionStopped) {
        throw new Error(
          'The terminal session closed before the command finished — ' +
          'the tab was closed or its shell exited'
        )
      }
      await new Promise(resolve => setTimeout(resolve, pollInterval))
    }

    // Timeout: return whatever followed the start sentinel (if it appeared)
    const lines = collectBufferLines(tabId)
    let startIdx = -1
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim() === startLine) {
        startIdx = i
        break
      }
    }
    const outLines = startIdx >= 0 ? lines.slice(startIdx + 1) : []
    return {
      stdout: outLines.join('\n').replace(/\n+$/, ''),
      stderr: '',
      stderrMerged: true as const,
      exitCode: null,
      durationMs: Date.now() - start,
      timedOut: true
    }
  }),

  mcpExecuteCommand: withTerminalActivity(async (args: ExecuteArgs, { tab }): Promise<ExecuteResult> => {
    const { store } = window
    const { command } = args
    const tabId = tab.id
    const timeoutMs = Math.min(Math.max(args.timeoutMs || 120000, 1000), 600000)
    const maxOutputBytes = args.maxOutputBytes || 204800
    // 'exec' (default): SSH exec channel with sentinel-PTY fallback.
    // 'pty': force sentinel capture in the visible terminal — for commands
    // that need a TTY (color output, sudo prompts, TTY-dependent tools).
    const requestedMode = args.mode === 'pty' ? 'pty' : 'exec'

    if (!command) {
      throw new Error('No command provided')
    }

    const isSsh = tab.type === 'ssh' || (!tab.type && !!tab.host)
    const start = Date.now()
    let result: CommandResult
    const mode = requestedMode === 'exec' && isSsh ? 'exec' : 'pty'

    setTabMcpStatus(tabId, 'running')
    try {
      if (mode === 'exec') {
        // SSH always supports exec. Surface failures immediately so a dead
        // connection cannot fall through to polling the PTY until timeout.
        const r = await execCmd(tabId, command, timeoutMs) as ExecOutput
        result = {
          stdout: r.stdout || '',
          stderr: r.stderr || '',
          stderrMerged: false,
          exitCode: typeof r.exitCode === 'number' ? r.exitCode : null,
          durationMs: Date.now() - start,
          timedOut: !!r.timedOut
        }
      } else {
        result = await store.mcpExecuteCommandPty({ command, tabId, timeoutMs })
      }
    } catch (err) {
      setTabMcpStatusAuto(tabId, 'error')
      throw err
    }
    setTabMcpStatusAuto(tabId, result.timedOut ? 'running' : 'done')

    const out = truncateTail(result.stdout, maxOutputBytes)
    const err = truncateTail(result.stderr, maxOutputBytes)

    return {
      stdout: out.text,
      stderr: err.text,
      stderrMerged: result.stderrMerged,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      truncated: out.truncated || err.truncated,
      mode,
      tabId
    }
  })
}
