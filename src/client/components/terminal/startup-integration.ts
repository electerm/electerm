import { isNetworkCliOutput } from './remote-device-detect.ts'
import type { StartupAddon } from '../../types/terminal-startup'
import type { StartupQueue } from './startup-queue'

// Shell integration injection window. `injectionQuietMs` of silence from the
// shell without an OSC 633 confirmation means the prompt will not report its
// cwd, and `injectionMaxWaitMs` is the ceiling for a shell that never answers
// at all; both are measured from the shell's own output, never from the clock
// at send time.
const injectionQuietMs = 1500
const injectionMaxWaitMs = 10000

// The queue owns the connection and decides which shell to support. This
// handshake owns the timers and callbacks for one attempted injection.
export function writeShellIntegration (queue: StartupQueue, addon: StartupAddon, integrationCmd: string) {
  return new Promise<'waiting-for-password' | undefined>((resolve) => {
    let done = false
    let gaveUp = false
    let pollTimer: ReturnType<typeof setInterval> | undefined
    const finish = (result?: 'waiting-for-password') => {
      if (done) {
        return
      }
      done = true
      clearInterval(pollTimer)
      pollTimer = undefined
      resolve(result)
    }
    // Stop hiding output *without* showing what was hidden: everything
    // buffered in this window is the echo of the injection itself, which is
    // exactly what the window exists to keep off the screen. Writing it out
    // is what made the injected script appear in a PowerShell tab (#4737).
    //
    // Failure recovery writes NO keys. A stray Enter here used to land in
    // whatever owned the terminal - a password / MFA prompt whose bytes the
    // window had swallowed, or a full-screen program - and submit an empty
    // password or drive the program. The screen stays as it was; the user's
    // own next keystroke (or a password prompt, which the addon now keeps
    // visible even during the window) takes it from there.
    const giveUp = () => {
      if (done) {
        return
      }
      gaveUp = true
      if (addon.outputSuppressed || addon.onSuppressionEndCallback) {
        addon.stopOutputSuppression(true)
      }
      finish()
    }

    const send = () => {
      const startedAt = Date.now()
      // A remote shell answers across the network, so its silence is worth
      // more than a local one's: one slow round trip must not read as "the
      // prompt will never confirm".
      const quietMs = queue.isRemoteShell() ? 2500 : injectionQuietMs
      let sawOutput = false
      let lastSeen = startedAt

      // The deadline is measured from the last chunk the shell sent, not
      // from the moment we typed: a shell that has not answered yet has not
      // read the command, so hiding a little longer costs nothing, while an
      // elapsed-time deadline expires *before* the shell even echoes -
      // PowerShell can take seconds to draw its very first prompt (conpty +
      // profile load), which is precisely how the injection ended up on
      // screen. Once the shell does answer, `quietMs` of silence without an
      // OSC 633 confirmation means the prompt will never report the cwd
      // (wrapped too early, or the user's profile replaced `prompt`
      // afterwards), so give up instead of hiding output indefinitely.
      pollTimer = setInterval(() => {
        if (done) {
          return
        }
        if (queue.addon !== addon || addon.disposed) {
          return giveUp()
        }
        const now = Date.now()
        const last = addon.getLastOutputTime()
        if (last > lastSeen) {
          lastSeen = last
          sawOutput = true
        }
        if (!sawOutput) {
          if (now - startedAt >= injectionMaxWaitMs) {
            giveUp()
          }
          return
        }
        if (now - lastSeen >= quietMs) {
          giveUp()
        }
      }, 200)

      // Start suppressing output before sending the integration command.
      // This hides the command and its output until a complete OSC 633
      // frame carrying a cwd confirms the hook is live. The addon's own
      // timer is only a backstop: the poll above decides. Neither the
      // backstop firing nor a frame without a cwd is a success: without a
      // confirmed cwd the script may never have run (wrong shell, silent
      // eval failure), so `shellInjected` must stay false - otherwise a
      // later SFTP-follow toggle reads it as "already injected" and never
      // retries, leaving the file manager stuck for the whole session.
      // The confirmation must also belong to the *current* connection: a
      // late frame from an addon a reconnect replaced says nothing about
      // the new pty, and must not mark it injected.
      addon.startOutputSuppression(injectionMaxWaitMs + 2000, (confirmed) => {
        // Authentication can take over after the write, before the shell
        // executes it. Keep the item queued until we have a prompt again.
        if (!confirmed && queue.pausedForPassword === addon) return finish('waiting-for-password')
        if (!gaveUp && !addon.disposed && confirmed && queue.addon === addon) {
          queue.shellInjected = true
          // The integration's confirmed prompt can repaint the same row.
          if (!queue.pendingUserInput) queue.resetSubmissions()
        }
        finish()
      }, true)
      addon._sendData(integrationCmd, true)
    }

    const onReady = async (ready: boolean) => {
      if (done || queue.addon !== addon || addon.disposed) {
        return finish()
      }
      if (queue.pausedForPassword === addon) return finish('waiting-for-password')
      if (queue.pendingUserInput) {
        await queue.verifyPromptAfterInput(addon)
        if (done || queue.addon !== addon || addon.disposed) return finish()
        if (queue.pausedForPassword === addon) return finish('waiting-for-password')
      }
      if (!ready || queue.pendingUserInput || addon._pendingInputUnknown ||
          addon._lineHasUnsubmittedInput?.() || addon._isAuthPrompt?.()) {
        // Booting shell, or one that never settles. Skip the injection:
        // a plain terminal is a far better outcome than a screen full of
        // script.
        return finish()
      }
      // Even a successful exec probe does not get to type into a device
      // CLI. Only passively received startup output is inspected here;
      // this check runs before output suppression starts, so the device
      // and the user's typing remain fully visible.
      if (queue.isRemoteShell() && isNetworkCliOutput(addon.getStartupOutput?.())) {
        return finish()
      }
      send()
    }

    // Wait for initial data (prompt/banner) to arrive before injecting
    addon.onInitialData(() => {
      if (done || queue.addon !== addon || addon.disposed) {
        return finish()
      }
      // And then wait for the prompt those bytes were not: see
      // waitForFirstPrompt. Nothing is typed until the shell is actually
      // listening, so no keystroke can sit in the console buffer and be
      // drawn after the suppression window is gone. A remote login banner
      // trickles over the network, so its "quiet" has to be longer - typing
      // into a half-drawn login prompt is how a password ends up in a log.
      queue.waitForFirstPrompt(addon, {
        quietMs: queue.isRemoteShell() ? 1500 : queue.promptReadyQuietMs
      }).then(onReady)
    })
  })
}
