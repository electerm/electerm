import { isWin } from '../../common/platform.ts'
import type { StartupHost } from '../../types/terminal-startup'
import type { StartupQueue } from './startup-queue'

export interface FirstPromptOptions {
  quietMs?: number
  timeoutMs?: number
  acceptInitialData?: boolean
}

export interface SettleOptions {
  timeoutMs?: number
  idleMs?: number
  usePrompt?: boolean
}

type SettleResult = 'prompt' | 'idle' | false

// Pacing: `settleIdleMs` of silence counts as "the shell is done",
// `settleTimeoutMs` caps the wait so a script that never returns can not
// stall the queue.
const settleIdleMs = 400
const settleTimeoutMs = 3000

/**
 * Wait for output followed by `quietMs` of silence. An SSH prompt may have
 * arrived before shell detection finished or SFTP follow was enabled.
 * WinPTY can deliver its entire prompt in the same tick as addon creation.
 *
 * Both halves matter. Silence alone is not "ready" - a shell that is still
 * booting (profile loading, conpty starting OpenConsole) is silent too, and
 * typing into it does not echo immediately: the console buffers the
 * keystrokes and the line editor draws them whenever it finally starts, which
 * can be seconds later, long after the suppression window closed. That is how
 * the injected script still ended up on screen (#4737). Output alone is not
 * ready either - the first bytes a pty sends are conpty's own init sequences,
 * printed before any prompt exists.
 *
 * Returns false when the terminal went away or the shell never settled, in
 * which case the caller must not type anything at all.
 */
export function waitForFirstPrompt (queue: StartupQueue, addon: StartupHost['attachAddon'], {
  quietMs = queue.promptReadyQuietMs,
  timeoutMs = queue.promptReadyTimeoutMs,
  acceptInitialData = queue.isSsh() || (queue.isLocal() && !isWin)
}: FirstPromptOptions = {}) {
  if (queue.isClosed() || !addon || addon.disposed) {
    return Promise.resolve(false)
  }
  return new Promise<boolean>((resolve) => {
    const startedAt = Date.now()
    let last = addon.getLastOutputTime ? addon.getLastOutputTime() : startedAt
    let sawOutput = false
    let done = false
    const finish = (result: boolean) => {
      if (done) {
        return
      }
      done = true
      clearInterval(pollTimer)
      resolve(result)
    }
    const pollTimer = setInterval(() => {
      if (queue.isClosed() || queue.addon !== addon || addon.disposed) {
        return finish(false)
      }
      const now = Date.now()
      const seen = addon.getLastOutputTime ? addon.getLastOutputTime() : now
      if (seen > last || (acceptInitialData && addon.hasReceivedInitialData)) {
        last = seen
        sawOutput = true
      }
      if (sawOutput && now - last >= quietMs) {
        return finish(true)
      }
      if (now - startedAt >= timeoutMs) {
        finish(false)
      }
    }, 100)
  })
}

/**
 * Wait until the terminal stops producing output before typing the next
 * queued item. Resolves on whichever comes first:
 *  - a fresh prompt (OSC 633 ;A), when shell integration is active - the
 *    exact "previous command finished" signal
 *  - no output for `idleMs`
 * Always resolves; `timeoutMs` caps it.
 */
export function waitForSettle (queue: StartupQueue, {
  timeoutMs = settleTimeoutMs,
  idleMs = settleIdleMs,
  usePrompt = true
}: SettleOptions = {}) {
  const addon = queue.addon
  if (queue.isClosed() || !addon || !addon.waitForOutputIdle || addon.disposed) {
    return Promise.resolve(false)
  }
  const idle = addon.waitForOutputIdle({ idleMs, timeoutMs })
  const tracker = usePrompt && queue.cmdAddon
  if (!tracker || !tracker.onPrompt) {
    return idle
  }
  return new Promise<SettleResult>((resolve) => {
    let done = false
    let unsubscribe: (() => void) | null = null
    const finish = (result: SettleResult) => {
      if (done) {
        return
      }
      done = true
      clearTimeout(capTimer)
      if (unsubscribe) {
        unsubscribe()
      }
      resolve(result)
    }
    unsubscribe = tracker.onPrompt(() => finish('prompt'))
    const capTimer = setTimeout(() => finish(false), timeoutMs + 200)
    queue.timers.add(capTimer)
    idle.then(quiet => finish(quiet ? 'idle' : false))
  })
}
