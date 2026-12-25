/**
 * Remote shell detection.
 *
 * Kept out of shell.js on purpose: it needs the network (exec channel), which drags
 * the whole app runtime into the import graph. shell.js stays pure so the
 * startup queue can be imported (and unit tested) on its own.
 */
import { execCmd } from './terminal-apis.js'
import { parseRemoteShellProbe } from './shell.js'
import { shellName } from './ssh-reload-state.js'

// SSH exec runs under the account shell. Checking $SHELL avoids guessing
// based on which shell binaries happen to be installed on the host.
const accountShellCommand = 'printf "%s\\n" "$SHELL"'
const approvalProbeTimeout = 2000
const remoteShellProbeTimeout = 3000

export async function detectRemoteShell (pid) {
  let timer
  try {
    // { silent: true } so this best-effort probe does not emit a
    // transport-level fetch warning; the terminal stays a plain interactive
    // session whenever the answer cannot be confirmed.
    const result = await Promise.race([
      execCmd(pid, accountShellCommand, remoteShellProbeTimeout, { silent: true }),
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ timedOut: true }), remoteShellProbeTimeout)
      })
    ])
    return parseRemoteShellProbe(result)
  } catch (err) {
    // Network devices and restricted servers often reject the auxiliary exec
    // channel. Unknown is the safe answer: do not guess `sh`, or a shell
    // script gets typed into a device CLI and its output is hidden while we
    // wait for an OSC 633 confirmation that will never arrive.
    console.warn('detectRemoteShell: probe unavailable, keeping plain terminal —', err?.message || err)
    return ''
  } finally {
    clearTimeout(timer)
  }
}

// Approval requires a verified executable. detectRemoteShell already returns ''
// unless the startup probe succeeded, so neither path can borrow a guess.
export async function probeAccountShell (pid) {
  let timer
  try {
    // The SSH channel-open timeout can exceed the command timeout.
    const result = await Promise.race([
      execCmd(pid, accountShellCommand, approvalProbeTimeout, { silent: true }),
      new Promise(resolve => { timer = setTimeout(resolve, approvalProbeTimeout) })
    ])
    if (result?.exitCode !== 0 || result.timedOut || result.stderr) return ''
    const path = result.stdout.trim()
    return /^\/(?:[\w.+-]+\/)*[\w.+-]+$/.test(path) ? shellName(path) : ''
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}
