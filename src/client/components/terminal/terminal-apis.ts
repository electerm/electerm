/**
 * terminal apis
 */

import { nanoid } from 'nanoid'
import type { Endpoint } from '../../models/profile'
import type { TunnelRequest } from '../../types/common-channel'
import fetch from '../../common/fetch-from-server'
import { ownSession } from './terminal-transport.ts'

export type { ExecOutput, TunnelRequest } from '../../types/common-channel'

type Options = Parameters<typeof fetch>[1]

// Identifies this page across web control socket reconnects. A reload creates a new owner.
const sshPageOwner = nanoid()

export async function createTerm (body: Endpoint, signal?: AbortSignal) {
  const { uid } = body
  if (typeof uid !== 'number' && !uid) throw new Error('Missing terminal session ID')
  const session = await fetch({
    body: { ...body, uid: String(uid) },
    sshPageOwner,
    action: 'create-terminal'
  })
  return ownSession(session, window.et, signal)
}

export function runCmd (pid: string, cmd: string, options?: Options) {
  return fetch({
    pid,
    cmd,
    action: 'run-cmd'
  }, options)
}

export function execCmd (pid: string, cmd: string, timeoutMs?: number, options?: Options) {
  return fetch({
    pid,
    cmd,
    timeoutMs,
    action: 'exec-cmd'
  }, options)
}

export function manageSshTunnel (pid: string, request: TunnelRequest) {
  return fetch({ action: 'manage-ssh-tunnel', pid, request, sshPageOwner })
}

export function resizeTerm (pid: string, cols: number, rows: number) {
  return fetch({
    pid,
    cols,
    rows,
    action: 'resize-terminal'
  })
}

export function toggleTerminalLog (pid: string) {
  return fetch({
    pid,
    action: 'toggle-terminal-log'
  })
}

export function toggleTerminalLogTimestamp (pid: string) {
  return fetch({
    pid,
    action: 'toggle-terminal-log-timestamp'
  })
}

export function setTerminalLogPath (pid: string, logPath: string) {
  return fetch({
    pid,
    logPath,
    action: 'set-terminal-log-path'
  })
}

export function startTerminalLogFile (pid: string, logFilePath: string, addTimeStampToTermLog: boolean) {
  return fetch({
    pid,
    logFilePath,
    addTimeStampToTermLog,
    action: 'start-terminal-log-file'
  })
}
