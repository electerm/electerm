import { useEffect, useMemo, useState } from 'react'
import { errorText } from '../../common/error-text.ts'
import {
  MONITOR_GROUP_NAMES,
  REMOTE_MONITOR_COMMANDS,
  REMOTE_MONITOR_INTERVALS,
  deriveNetworkRates,
  getUsageLevel,
  isMonitorGroupName,
  type MonitorGroup,
  type MonitorGroupName,
  type MonitorSnapshot,
  type NetworkSample,
  parseActivities,
  parseCpu,
  parseDisks,
  parseMemory,
  parseNetwork,
  parseSysInfo,
  parseUptime,
  parseUsers
} from './monitor-model.ts'

type Executor = (command: string) => Promise<unknown>
type Listener = (snapshot: MonitorSnapshot) => void
type Timer = ReturnType<typeof setTimeout>

interface Subscription {
  groups: Set<MonitorGroupName>
  listener: Listener
}

interface Runner {
  timer: Timer | null
  failures: number
}

async function executeRemoteCommand (sessionId: string, command: string) {
  const { execCmd } = await import('../terminal/terminal-apis.js')
  return execCmd(sessionId, command, 5000, { silent: true })
}
let subscriptionSequence = 0

function emptyGroup () {
  return {
    status: 'idle' as const,
    data: null,
    updatedAt: null,
    error: null
  }
}

export function createEmptyMonitorSnapshot (sessionId = ''): MonitorSnapshot {
  // Every command has its own initially empty group. fromEntries loses the keys.
  const groups = Object.fromEntries(MONITOR_GROUP_NAMES.map(name => [name, emptyGroup()]))
  return {
    sessionId,
    groups: groups as Record<MonitorGroupName, ReturnType<typeof emptyGroup>>,
    cpuHistory: [],
    levels: { cpu: 'unknown', memory: 'unknown', disks: {} }
  }
}

function isCommandResult (result: unknown): result is Record<string, unknown> {
  return !!result && typeof result === 'object'
}

function unsupportedResult (result: Record<string, unknown> | null) {
  if (!result) {
    return false
  }
  const message = `${result.stderr || ''} ${result.error || ''}`
  return result.exitCode === 126 ||
    result.exitCode === 127 ||
    /not found|unsupported|no such file/i.test(message)
}

function failedResult (result: Record<string, unknown> | null) {
  return !result ||
    result.timedOut === true ||
    (result.exitCode !== null && result.exitCode !== undefined && result.exitCode !== 0)
}

// Keep each parser's data paired with its group for history and level updates.
type ParsedGroup = {
  [Name in MonitorGroupName]: { name: Name, data: MonitorGroup<Name>['data'] }
}[MonitorGroupName] & { raw?: NetworkSample }

function parseGroup (
  name: MonitorGroupName,
  results: unknown[],
  sampleTimestamp: number,
  previousNetwork: NetworkSample | null
): ParsedGroup | null {
  const result = results[0]
  if (name === 'sysinfo') return { name, data: parseSysInfo(result, results[1]) }
  if (name === 'cpu') return { name, data: parseCpu(result) }
  if (name === 'memory') return { name, data: parseMemory(result) }
  if (name === 'uptime') return { name, data: parseUptime(result, sampleTimestamp) }
  if (name === 'users') return { name, data: parseUsers(result) }
  if (name === 'disks') return { name, data: parseDisks(result) }
  if (name === 'activities') return { name, data: parseActivities(result) }
  if (name === 'network') {
    const parsed = parseNetwork(result)
    if (!parsed) {
      return null
    }
    const current = {
      ...parsed,
      sampleTimestamp
    }
    return {
      name,
      data: deriveNetworkRates(previousNetwork, current, sampleTimestamp),
      raw: current
    }
  }
  return null
}

export class SessionMonitor {
  declare readonly sessionId: string
  declare readonly executor: Executor
  declare snapshot: MonitorSnapshot
  declare readonly subscriptions: Map<number, Subscription>
  declare readonly runners: Map<MonitorGroupName, Runner>
  declare networkSample: NetworkSample | null
  declare cleanupTimer: Timer | null

  constructor (sessionId: string, executor?: Executor) {
    this.sessionId = sessionId
    this.executor = executor || (command => executeRemoteCommand(
      this.sessionId,
      command
    ))
    this.snapshot = createEmptyMonitorSnapshot(sessionId)
    this.subscriptions = new Map()
    this.runners = new Map()
    this.networkSample = null
    this.cleanupTimer = null
  }

  subscribe (groups: readonly string[], listener: Listener) {
    const id = ++subscriptionSequence
    clearTimeout(this.cleanupTimer ?? undefined)
    this.cleanupTimer = null
    this.subscriptions.set(id, {
      groups: new Set(groups.filter(isMonitorGroupName)),
      listener
    })
    listener(this.snapshot)
    this.reconcile()
    return () => {
      this.subscriptions.delete(id)
      this.reconcile()
      if (!this.subscriptions.size) {
        this.cleanupTimer = setTimeout(() => {
          if (!this.subscriptions.size) {
            this.destroy()
            monitors.delete(this.sessionId)
          }
        }, 5 * 60 * 1000)
      }
    }
  }

  requestedGroups () {
    const requested = new Set<MonitorGroupName>()
    for (const subscription of this.subscriptions.values()) {
      for (const group of subscription.groups) {
        requested.add(group)
      }
    }
    return requested
  }

  reconcile () {
    const requested = this.requestedGroups()
    for (const name of this.runners.keys()) {
      if (!requested.has(name)) {
        this.stopGroup(name)
      }
    }
    for (const name of requested) {
      this.startGroup(name)
    }
  }

  startGroup (name: MonitorGroupName) {
    if (this.runners.has(name)) {
      return
    }
    const current = this.snapshot.groups[name]
    if (REMOTE_MONITOR_INTERVALS[name] === 0 && current.status === 'ready') {
      return
    }
    if (current.status === 'unsupported') {
      return
    }
    const runner = {
      timer: null,
      failures: 0
    }
    this.runners.set(name, runner)
    this.runGroup(name, runner)
  }

  stopGroup (name: MonitorGroupName) {
    const runner = this.runners.get(name)
    if (!runner) {
      return
    }
    clearTimeout(runner.timer ?? undefined)
    this.runners.delete(name)
    if (name === 'network') {
      this.networkSample = null
    }
  }

  updateGroup (name: MonitorGroupName, update: Pick<MonitorGroup, 'status' | 'error'>) {
    this.snapshot = {
      ...this.snapshot,
      groups: {
        ...this.snapshot.groups,
        [name]: {
          ...this.snapshot.groups[name],
          ...update
        }
      }
    }
    this.emit()
  }

  emit () {
    for (const subscription of this.subscriptions.values()) {
      subscription.listener(this.snapshot)
    }
  }

  async execute (command: string) {
    return this.executor(command)
  }

  async runGroup (name: MonitorGroupName, runner: Runner) {
    if (this.runners.get(name) !== runner) {
      return
    }
    const previous = this.snapshot.groups[name]
    if (previous.data === null || previous.data === undefined) {
      this.updateGroup(name, {
        status: 'loading',
        error: null
      })
    }
    let unsupported = false
    try {
      const definition = REMOTE_MONITOR_COMMANDS[name]
      const commands = typeof definition === 'string' ? [definition] : definition
      const results: unknown[] = []
      for (const command of commands) {
        const result = await this.execute(command)
        if (this.runners.get(name) !== runner) {
          return
        }
        const response = isCommandResult(result) ? result : null
        if (failedResult(response)) {
          unsupported = unsupportedResult(response)
          const error = new Error(response?.timedOut
            ? 'Remote monitor command timed out'
            : String(response?.stderr || 'Remote monitor command failed'))
          throw Object.assign(error, { result })
        }
        results.push(result)
      }
      const sampleTimestamp = Date.now()
      const parsed = parseGroup(name, results, sampleTimestamp, this.networkSample)
      if (parsed?.name === 'network' && parsed.raw) {
        this.networkSample = parsed.raw
      }
      if (!parsed || parsed.data === null) {
        throw new Error('Remote monitor response could not be parsed')
      }
      runner.failures = 0
      let cpuHistory = this.snapshot.cpuHistory
      if (parsed.name === 'cpu' && Number.isFinite(parsed.data)) {
        cpuHistory = [
          ...cpuHistory,
          { timestamp: sampleTimestamp, value: parsed.data }
        ].slice(-60)
      }
      const levels = { ...this.snapshot.levels }
      if (parsed.name === 'cpu') levels.cpu = getUsageLevel(parsed.data, levels.cpu)
      if (parsed.name === 'memory') levels.memory = getUsageLevel(parsed.data.percent, levels.memory)
      if (parsed.name === 'disks') {
        levels.disks = Object.fromEntries(parsed.data.map(disk => [
          disk.mount, getUsageLevel(disk.percent, levels.disks[disk.mount])
        ]))
      }
      this.snapshot = {
        ...this.snapshot,
        levels,
        cpuHistory,
        groups: {
          ...this.snapshot.groups,
          [parsed.name]: {
            status: 'ready',
            data: parsed.data,
            updatedAt: sampleTimestamp,
            error: null
          }
        }
      }
      this.emit()
    } catch (error) {
      if (this.runners.get(name) !== runner) {
        return
      }
      runner.failures += 1
      this.updateGroup(name, {
        status: unsupported
          ? 'unsupported'
          : previous.data !== null && previous.data !== undefined
            ? 'stale'
            : 'error',
        error: errorText(error)
      })
      if (unsupported) {
        this.stopGroup(name)
        return
      }
    }
    if (this.runners.get(name) !== runner) {
      return
    }
    const interval = REMOTE_MONITOR_INTERVALS[name]
    if (interval > 0 || runner.failures > 0) {
      const baseInterval = interval || 5000
      const backoff = Math.min(baseInterval * (2 ** runner.failures), 60000)
      runner.timer = setTimeout(() => this.runGroup(name, runner), backoff)
    } else {
      this.runners.delete(name)
    }
  }

  destroy () {
    clearTimeout(this.cleanupTimer ?? undefined)
    this.cleanupTimer = null
    for (const name of [...this.runners.keys()]) {
      this.stopGroup(name)
    }
    this.subscriptions.clear()
    this.networkSample = null
  }
}

const monitors = new Map<string, SessionMonitor>()

function getSessionMonitor (sessionId: string) {
  let monitor = monitors.get(sessionId)
  if (!monitor) {
    monitor = new SessionMonitor(sessionId)
    monitors.set(sessionId, monitor)
  }
  return monitor
}

export function subscribeRemoteMonitor (sessionId: string, groups: readonly string[], listener: Listener) {
  return getSessionMonitor(sessionId).subscribe(groups, listener)
}

function documentIsVisible () {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden'
}

export function useRemoteMonitor (sessionId: string, groups: readonly MonitorGroupName[], enabled = true) {
  const [visible, setVisible] = useState(documentIsVisible)
  const [snapshot, setSnapshot] = useState(() => createEmptyMonitorSnapshot(sessionId))
  const groupKey = useMemo(() => [...new Set(groups)].sort().join(','), [groups])

  useEffect(() => {
    const onVisibilityChange = () => setVisible(documentIsVisible())
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  useEffect(() => {
    setSnapshot(createEmptyMonitorSnapshot(sessionId))
    if (!enabled || !visible || !sessionId || !groupKey) {
      return
    }
    return subscribeRemoteMonitor(
      sessionId,
      groupKey.split(',').filter(Boolean),
      setSnapshot
    )
  }, [enabled, groupKey, sessionId, visible])

  return snapshot.sessionId === sessionId
    ? snapshot
    : createEmptyMonitorSnapshot(sessionId)
}
