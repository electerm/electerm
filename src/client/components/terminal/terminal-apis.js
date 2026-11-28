/**
 * terminal apis
 */

import fetch from '../../common/fetch-from-server'
import { ownSession } from './terminal-transport.js'

export async function createTerm (body, signal) {
  const session = await fetch({
    body,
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
  return fetch({ action: 'manage-ssh-tunnel', pid, request })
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
