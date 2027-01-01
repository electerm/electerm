import uid from '../common/uid.js'
import { getTerminalRef } from '../components/common/ref.js'
import { runCmd } from '../components/terminal/terminal-apis.js'
import { getIdleShellType } from '../components/terminal/idle-shell.js'
import { isTerminalMoving } from './quick-command.js'
import { setTabMcpStatus, setTabMcpStatusAuto, withTerminalActivity } from './mcp-activity.js'

const backgroundTasks = new Map()

function taskFiles (id) {
  return {
    logFile: `/tmp/electerm-${id}.log`,
    pidFile: `/tmp/electerm-${id}.pid`,
    exitFile: `/tmp/electerm-${id}.exit`
  }
}

const monitor = withTerminalActivity(async ({ tabId, cmd }, { term }) => {
  if (term?.isSsh()) return runCmd(tabId, cmd)
  // Local monitoring shares the user's PTY. Use the POSIX sentinel capture
  // only at an empty shell prompt so output excludes the prompt and history.
  const shell = await getIdleShellType(tabId)
  if (!['sh', 'bash', 'zsh', 'dash', 'ash'].includes(shell)) {
    throw new Error('Wait for the terminal to return to an empty POSIX shell prompt, then retry background monitoring.')
  }
  const result = await window.store.mcpExecuteCommandPty({ command: cmd, tabId, timeoutMs: 10000 })
  if (result.timedOut) throw new Error('Background monitor command timed out')
  return result.stdout
})

function runMonitorCmd (tabId, cmd) {
  return monitor({ tabId, cmd })
}

async function readTaskPid (task) {
  const output = await runMonitorCmd(task.tabId,
    `cat ${task.pidFile} 2>/dev/null`)
  const pid = output.trim()
  if (pid && !/^[1-9]\d*$/.test(pid)) throw new Error('Invalid background task PID')
  return pid
}

export default {
  // A detached job can finish without being polled. Its last known status
  // must never block a move or cause a monitor command to be typed on drag.
  getMcpBackgroundTasks (tabId) {
    return Array.from(backgroundTasks.values()).filter(task => task.tabId === tabId)
  },

  releaseMcpBackgroundTasks (tabId) {
    for (const task of backgroundTasks.values()) {
      if (task.tabId === tabId) backgroundTasks.delete(task.id)
    }
    setTabMcpStatus(tabId, '')
  },

  restoreMcpBackgroundTasks (tabId, tasks = []) {
    for (const task of tasks) {
      // Monitor commands interpolate these paths. Only derive them locally.
      if (typeof task.id !== 'string' || !/^bg-\d+-[\w-]+$/.test(task.id)) continue
      backgroundTasks.set(task.id, { ...task, tabId, ...taskFiles(task.id) })
    }
  },

  mcpRunBackgroundCommand (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }
    if (!args.command) {
      throw new Error('No command provided')
    }

    // Jobs started at the same time in different windows can end up together.
    const taskId = `bg-${Date.now()}-${uid()}`
    const { logFile, pidFile, exitFile } = taskFiles(taskId)

    // Encode command as base64 to avoid all quote-escaping issues.
    // The subshell runs the user's command, captures its exit code, then cleans up the PID file.
    const b64 = btoa(args.command)
    const inner = `eval "$(echo ${b64} | base64 --decode)" > ${logFile} 2>&1; e=$?; echo $e > ${exitFile}; rm -f ${pidFile}`
    const wrapped = `nohup bash -c '${inner}' </dev/null >/dev/null 2>&1 & echo $! > ${pidFile}; disown`

    store.mcpSendTerminalCommand({ command: wrapped, tabId, inputOnly: false })

    const task = {
      id: taskId,
      command: args.command,
      tabId,
      startTime: Date.now(),
      logFile,
      pidFile,
      exitFile,
      status: 'started'
    }
    backgroundTasks.set(taskId, task)
    setTabMcpStatus(task.tabId, 'running')

    return {
      taskId,
      tabId,
      logFile,
      pidFile,
      exitFile,
      message: 'Command started in background. Use get_background_task_status to check.'
    }
  },

  async mcpGetBackgroundTaskStatus (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const pid = await readTaskPid(task)

    if (!pid) {
      // PID file is gone. The wrapper removes it when the command finishes,
      // so a missing PID file usually means COMPLETED — check the exit file
      // before reporting unknown.
      const exitOutput = await runMonitorCmd(task.tabId,
        `cat ${task.exitFile} 2>/dev/null`)
      const exitCode = exitOutput.trim()
      if (exitCode !== '') {
        task.status = 'completed'
        task.exitCode = parseInt(exitCode, 10)
        task.endTime = Date.now()
        setTabMcpStatusAuto(task.tabId, 'done')
        return { ...task, status: 'completed', exitCode: task.exitCode }
      }
      return { ...task, status: 'unknown', message: 'PID file not found' }
    }

    const aliveCheck = await runMonitorCmd(task.tabId,
      `kill -0 ${pid} 2>/dev/null && echo alive || echo dead`)

    if (aliveCheck.trim() === 'alive') {
      task.status = 'running'
      setTabMcpStatus(task.tabId, 'running')
      return { ...task, pid, status: 'running' }
    }

    // Process exited — read exit code
    const exitOutput = await runMonitorCmd(task.tabId,
      `cat ${task.exitFile} 2>/dev/null`)
    const exitCode = exitOutput.trim()

    task.status = 'completed'
    task.exitCode = exitCode !== '' ? parseInt(exitCode, 10) : null
    task.endTime = Date.now()
    setTabMcpStatusAuto(task.tabId, 'done')
    return { ...task, pid, status: 'completed', exitCode: task.exitCode }
  },

  async mcpGetBackgroundTaskLog (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const lines = args.lines ?? 100
    if (!Number.isSafeInteger(lines) || lines < 0) throw new Error('Expected a non-negative integer for lines')
    const output = await runMonitorCmd(task.tabId,
      `tail -n ${lines} ${task.logFile} 2>/dev/null || echo '(no output yet)'`)

    return {
      taskId: task.id,
      output: output.trim(),
      lines
    }
  },

  async mcpCancelBackgroundTask (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const pid = await readTaskPid(task)

    if (pid) {
      await runMonitorCmd(task.tabId,
        `kill ${pid} 2>/dev/null; echo $? > ${task.exitFile}`)
      task.status = 'cancelled'
      task.endTime = Date.now()
      setTabMcpStatus(task.tabId, '')
      return {
        taskId: task.id,
        pid,
        status: 'cancelled',
        message: 'Process killed'
      }
    }

    return {
      taskId: task.id,
      status: 'unknown',
      message: 'PID not found, task may have already finished'
    }
  },

  // Remove remote temp files (log/pid/exit) and untrack the task.
  // Used by the MCP Tasks TTL sweep; safe to call on unknown tasks.
  async mcpCleanupBackgroundTask (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      return { success: true, message: 'Task not tracked (already cleaned)' }
    }
    if (isTerminalMoving(task.tabId, getTerminalRef(task.tabId))) {
      throw new Error('The terminal tab is moving. Retry in its current window.')
    }
    try {
      await runMonitorCmd(task.tabId,
        `rm -f ${task.logFile} ${task.pidFile} ${task.exitFile}`)
    } catch (_) {
      // best-effort remote cleanup
    }
    backgroundTasks.delete(args.taskId)
    setTabMcpStatus(task.tabId, '')
    return { success: true, taskId: args.taskId }
  }
}
