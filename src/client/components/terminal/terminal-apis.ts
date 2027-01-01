/**
 * terminal apis
 */

import { nanoid } from 'nanoid'
import type { DataId } from '../../common/bookmark-types'
import type { StoreTab } from '../../store/init-state'
import type { TerminalEndpoint } from '../../types/socket'
import fetch from '../../common/fetch-from-server'
import { ownSession } from './terminal-transport.ts'

export interface ExecOutput {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

type Options = Parameters<typeof fetch>[1]
type TunnelResults = NonNullable<StoreTab['sshTunnelResults']>
export type TunnelRequest = { command: 'list' } |
  { command: 'add', tunnel: TunnelResults[number]['sshTunnel'] } |
  { command: 'start' | 'stop' | 'remove', tunnelId: DataId }

// Identifies this page across web control socket reconnects. A reload creates a new owner.
const sshPageOwner = nanoid()

export async function createTerm (body: object, signal?: AbortSignal) {
  const session = await fetch<TerminalEndpoint>({
    body,
    sshPageOwner,
    action: 'create-terminal'
  })
  return ownSession(session, window.et, signal)
}

export function runCmd (pid: string, cmd: string, options?: Options) {
  return fetch<string>({
    pid,
    cmd,
    action: 'run-cmd'
  }, options)
}

export function execCmd (pid: string, cmd: string, timeoutMs?: number, options?: Options) {
  return fetch<ExecOutput>({
    pid,
    cmd,
    timeoutMs,
    action: 'exec-cmd'
  }, options)
}

export function manageSshTunnel (pid: string, request: TunnelRequest) {
  return fetch<TunnelResults>({ action: 'manage-ssh-tunnel', pid, request, sshPageOwner })
}

export function resizeTerm (pid: string, cols: number, rows: number) {
  return fetch<'ok'>({
    pid,
    cols,
    rows,
    action: 'resize-terminal'
  })
}

export function toggleTerminalLog (pid: string) {
  return fetch<'ok'>({
    pid,
    action: 'toggle-terminal-log'
  })
}

export function toggleTerminalLogTimestamp (pid: string) {
  return fetch<'ok'>({
    pid,
    action: 'toggle-terminal-log-timestamp'
  })
}

export function setTerminalLogPath (pid: string, logPath: string) {
  return fetch<'ok'>({
    pid,
    logPath,
    action: 'set-terminal-log-path'
  })
}

export function startTerminalLogFile (pid: string, logFilePath: string, addTimeStampToTermLog: boolean) {
  return fetch<'ok'>({
    pid,
    logFilePath,
    addTimeStampToTermLog,
    action: 'start-terminal-log-file'
  })
}
