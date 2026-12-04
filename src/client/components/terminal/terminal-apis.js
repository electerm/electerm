/**
 * terminal apis
 */

import { nanoid } from 'nanoid'
import fetch from '../../common/fetch-from-server'
import { ownSession } from './terminal-transport.js'

// Identifies this page across web control socket reconnects. A reload creates a new owner.
const sshPageOwner = nanoid()

export async function createTerm (body, signal) {
  const session = await fetch({
    body,
    sshPageOwner,
    action: 'create-terminal'
  })
  return ownSession(session, window.et, signal)
}

export function runCmd (pid, cmd, options) {
  return fetch({
    pid,
    cmd,
    action: 'run-cmd'
  }, options)
}

export function execCmd (pid, cmd, timeoutMs, options) {
  return fetch({
    pid,
    cmd,
    timeoutMs,
    action: 'exec-cmd'
  }, options)
}

export function manageSshTunnel (pid, request) {
  return fetch({ action: 'manage-ssh-tunnel', pid, request, sshPageOwner })
}

export function resizeTerm (pid, cols, rows) {
  return fetch({
    pid,
    cols,
    rows,
    action: 'resize-terminal'
  })
}

export function toggleTerminalLog (pid) {
  return fetch({
    pid,
    action: 'toggle-terminal-log'
  })
}

export function toggleTerminalLogTimestamp (pid) {
  return fetch({
    pid,
    action: 'toggle-terminal-log-timestamp'
  })
}

export function setTerminalLogPath (pid, logPath) {
  return fetch({
    pid,
    logPath,
    action: 'set-terminal-log-path'
  })
}

export function startTerminalLogFile (pid, logFilePath, addTimeStampToTermLog) {
  return fetch({
    pid,
    logFilePath,
    addTimeStampToTermLog,
    action: 'start-terminal-log-file'
  })
}
