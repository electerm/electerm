/**
 * Holds ordinary user input while a startup directory is being restored.
 *
 * A restored shell is supposed to end up in the saved directory *before* the
 * user's own commands run. Typing the `cd` after those commands is what made
 * the restored directory arrive "too late" and move a shell the user had
 * already started working in. The gate keeps the two in order without
 * cancelling the restore.
 *
 * The gate is deliberately a plain state machine: it does not know about
 * sockets, prompts or passwords. The caller decides what is ordinary input
 * (buffer it), what must pass immediately (a password/MFA response, an Expect
 * response, the directory command itself), and when to replay. `release`
 * deactivates *before* replaying, so input produced during replay is never
 * captured a second time.
 */
export class StartupInputGate {
  constructor (onInterrupt) {
    this.onInterrupt = onInterrupt
    this.addon = null
    this.pending = []
    this.contexts = []
  }

  /** Start holding input for this connection. A new connection replaces the
   * old generation: its own stale input must not be replayed into it. */
  begin (addon) {
    this.addon = addon
    this.pending = []
    this.contexts = []
  }

  isActive (addon) {
    return !!this.addon && addon === this.addon
  }

  /**
   * @returns {boolean} true when the caller must NOT send `data` now;
   *   false when it should follow its normal path (no gate, another
   *   connection, or an explicitly bypassed write).
   */
  capture (addon, data, bypass = false, context) {
    if (!this.isActive(addon)) return false
    const interrupt = data === '\x03' || (data instanceof Uint8Array && data.length === 1 && data[0] === 3)
    if (interrupt) {
      // The PTY cannot cancel keystrokes it hasn't received yet.
      this.pending = []
      this.contexts = []
      this.onInterrupt?.(addon)
      return false
    }
    if (bypass) return false
    this.pending.push(data)
    this.contexts.push(context)
    return true
  }

  /** Replay everything captured, in order, then deactivate. */
  release (addon, send) {
    if (!this.isActive(addon)) {
      return 0
    }
    const pending = this.pending
    const contexts = this.contexts
    this.dispose()
    for (let i = 0; i < pending.length; i++) {
      send(pending[i], contexts[i])
    }
    return pending.length
  }

  dispose () {
    this.addon = null
    this.pending = []
    this.contexts = []
  }
}

export default StartupInputGate
