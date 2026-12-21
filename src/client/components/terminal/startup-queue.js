/**
 * Startup queue for a terminal session.
 *
 * Everything that has to be typed into a freshly connected shell goes through
 * here, strictly one item at a time:
 *
 *   shell integration injection  ->  cd/startDirectory  ->  runScripts
 *
 * Two rules keep it reliable:
 *
 * 1. Only one drain loop owns the queue at a time, and every queue generation
 *    carries a token. A reconnect (or a config toggle that rebuilds the queue)
 *    bumps the token, so a loop still waiting on the *old* connection stops
 *    instead of stealing items from the new queue - that used to silently drop
 *    the remaining run scripts.
 * 2. Ordinary scripts wait for the shell to settle between writes. An Expect
 *    step listens before the preceding write for its literal prompt text.
 */
import {
  getShellIntegrationCommand,
  detectShellType,
  shellIntegrationTypes
} from './shell.js'
import {
  createRestoreCwdCommand,
  createWindowsCdCommand,
  isPowerShellExecutable,
  isRestorableTerminalTab
} from './ssh-reload-state.js'
import { getPowerShellSpawnArgs } from '../../common/powershell-integration.js'
import { isMac, isWin } from '../../common/platform.js'

// Pacing: `settleIdleMs` of silence counts as "the shell is done",
// `settleTimeoutMs` caps the wait so a script that never returns can not
// stall the queue.
const settleIdleMs = 400
const settleTimeoutMs = 3000
const expectTimeoutMs = 10000
const isExpectText = value => typeof value === 'string' && /^[^\p{Cc}]+$/u.test(value)
// Ceiling for the best-effort remote shell probe. detectRemoteShell opens an
// extra exec channel and runCmd has no timeout of its own, so a server that
// never answers would otherwise block the whole queue forever.
const remoteShellDetectTimeoutMs = 3000
// Shell integration injection window. `injectionQuietMs` of silence from the
// shell without an OSC 633 confirmation means the prompt will not report its
// cwd, and `injectionMaxWaitMs` is the ceiling for a shell that never answers
// at all; both are measured from the shell's own output, never from the clock
// at send time (see injectShellIntegration).
const injectionQuietMs = 1500
const injectionMaxWaitMs = 10000
// How long a shell is given to draw its first prompt before injection is
// skipped. Typing earlier is what put the script on screen (#4737): the
// console holds the keystrokes until the line editor starts, which can be
// seconds later and long after the suppression window has closed.
const promptReadyQuietMs = 400
const promptReadyTimeoutMs = 8000

export class StartupQueue {
  /**
   * @param {object} term - the terminal component (host)
   * @param {object} [deps] - `detectRemoteShell` needs the network, so it is
   *   injected: it keeps this module free of the app runtime and makes the
   *   queue testable on its own.
   */
  constructor (term, deps = {}) {
    this.term = term
    this.detectRemoteShell = deps.detectRemoteShell || (() => Promise.resolve('sh'))
    this.hasStartupPrompt = deps.hasStartupPrompt
    this.warn = deps.warn
    this.queue = []
    this.token = 0
    this.running = false
    this.pausedForPassword = null
    this.expect = null
    this.expectTimeoutMs = expectTimeoutMs
    this.shellInjected = false
    this.shellType = null
    this.timers = new Set()
    // Timings of the "is the shell listening yet?" wait (see
    // waitForFirstPrompt). Instance fields so a test can shorten them.
    this.promptReadyQuietMs = promptReadyQuietMs
    this.promptReadyTimeoutMs = promptReadyTimeoutMs
  }

  dispose = () => {
    this.token++
    this.cancelDelay?.()
    this.expect?.finish(false)
    this.pausedForPassword = null
    for (const t of this.timers) {
      clearTimeout(t)
    }
    this.timers.clear()
    this.queue = []
    this.running = false
  }

  // ---- host accessors ----

  get addon () {
    return this.term.attachAddon
  }

  get cmdAddon () {
    return this.term.cmdAddon
  }

  isClosed = () => {
    return !!this.term.onClose
  }

  isSsh = () => {
    return this.term.isSsh ? this.term.isSsh() : this.getTabType() === 'ssh'
  }

  isLocal = () => {
    return this.term.isLocal ? this.term.isLocal() : this.getTabType() === 'local'
  }

  getTabType = () => {
    return this.term.props?.tab?.type
  }

  isTelnet = () => {
    if (this.term.isTelnet) {
      return this.term.isTelnet()
    }
    return this.getTabType() === 'telnet'
  }

  isSerial = () => {
    if (this.term.isSerial) {
      return this.term.isSerial()
    }
    return this.getTabType() === 'serial'
  }

  isRemoteShell = () => {
    return this.isSsh() || this.isTelnet() || this.isSerial()
  }

  isRestorable = () => {
    const tab = this.term.props?.tab || {}
    if (typeof this.term.isShellTerminal === 'function') {
      return this.term.isShellTerminal()
    }
    return isRestorableTerminalTab(tab)
  }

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
  waitForFirstPrompt = (addon, {
    quietMs = this.promptReadyQuietMs,
    timeoutMs = this.promptReadyTimeoutMs,
    acceptInitialData = this.isSsh()
  } = {}) => {
    if (this.isClosed() || !addon || addon.disposed) {
      return Promise.resolve(false)
    }
    return new Promise((resolve) => {
      const startedAt = Date.now()
      let last = addon.getLastOutputTime ? addon.getLastOutputTime() : startedAt
      let sawOutput = false
      let done = false
      const finish = (result) => {
        if (done) {
          return
        }
        done = true
        clearInterval(pollTimer)
        resolve(result)
      }
      const pollTimer = setInterval(() => {
        if (this.isClosed() || this.addon !== addon || addon.disposed) {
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
   * The executable and arguments this local tab was spawned with.
   *
   * Mirrors the `execOpts` branch in term-socket.js: a bookmark-level value
   * wins over the global setting, and the arguments come from the same level as
   * the executable. The server receives exactly these, so asking the same
   * question here gives the same answer it did.
   *
   * @returns {{shell: string, args: string[]}}
   */
  getLocalExec = () => {
    const { config, tab = {} } = this.term.props
    const prop = isWin ? 'execWindows' : isMac ? 'execMac' : 'execLinux'
    const args = (tab[prop] ? tab[`${prop}Args`] : config[`${prop}Args`]) || []
    return {
      // `localShell` is what the session actually spawned, when the host knows
      shell: this.term.localShell || tab[prop] || config[prop] || '',
      args
    }
  }

  /**
   * The shell a *local* tab actually spawned: the bookmark's (profile-applied)
   * executable first, then the global setting.
   */
  getLocalShellType = () => detectShellType(this.getLocalExec().shell)

  /**
   * Did the pty already load the shell integration as a spawn argument?
   * See common/powershell-integration.js.
   */
  isSpawnInjectedShell = (shellType) => {
    if (!this.isLocal() || shellType !== 'powershell') {
      return false
    }
    const { shell, args } = this.getLocalExec()
    return getPowerShellSpawnArgs(shell, args) !== null
  }

  waitForScriptDelay = (ms) => {
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer)
        this.cancelDelay = null
        resolve()
      }
      const timer = setTimeout(finish, ms)
      this.cancelDelay = finish
    })
  }

  // ---- queue ----

  runInitScript = (localShell) => {
    const { term } = this
    window.store.triggerResize()
    const {
      startDirectory,
      startDirectoryLocal,
      runScripts
    } = term.props.tab

    const scripts = []
    for (const [index, step] of (runScripts || []).entries()) {
      if (step?.type === 'expect') {
        if (this.isSsh()) scripts.push({ ...step, row: index + 1 })
      } else if (step) {
        scripts.push(step)
      }
    }
    // The SSH form initially contains an empty command with a default delay.
    // When Expect is the first actual step, keep its original warning number
    // but don't let empty placeholders consume the initial prompt.
    const first = scripts.findIndex(step => step.type === 'expect' || step.script)
    if (scripts[first]?.type === 'expect') {
      scripts.splice(0, first)
      scripts[0].useCurrentPrompt = true
    }
    const reloadCwd = term.props.config.restoreTerminalSessionOnReload && this.isRestorable()
      ? term.props.tab._reloadState?.cwd
      : ''
    // A local tab answers to the *local* start directory and nothing else: the
    // bookmark value, then the global setting, then the CLI `--init-folder`
    // that created the default tab. `startDirectory` is the far side's
    // directory (ssh/telnet/serial) and is meaningless on this machine - typing
    // it into a local shell would only move the user somewhere that does not
    // exist.
    const startFolder = reloadCwd ||
      (this.isLocal()
        ? startDirectoryLocal ||
          term.props.config.startDirectoryLocal ||
          window.initFolder
        : startDirectory)
    // Remember where the shell started: it is the base for resolving a relative
    // path the user ctrl+clicks, for the whole time shell integration has not
    // reported a live cwd yet (and forever, on shells that cannot report one).
    term.setInitialCwd?.(startFolder || '')
    let cwdCommand = ''
    if (startFolder) {
      // No `|| cd "<raw>"` fallback: these helpers return '' for a path they
      // refuse (control characters, over-long), and interpolating the raw value
      // instead would hand `startDirectory` - which a quick-connect link can
      // set - straight to the shell as a command.
      const shell = localShell || this.getLocalExec().shell
      const usePosix = this.isRemoteShell() || (this.isLocal() && !isWin && !isPowerShellExecutable(shell))
      cwdCommand = usePosix
        ? createRestoreCwdCommand(startFolder)
        : createWindowsCdCommand(startFolder, shell)
    }
    if (cwdCommand) {
      scripts.unshift({ script: cwdCommand, delay: 0, startupDirectory: true })
    }

    const token = ++this.token
    this.cancelDelay?.()
    this.expect?.finish(false)
    this.pausedForPassword = null
    this.queue = []
    // A new connection is a new pty: whatever was injected into the previous
    // one did not survive it, so the "already injected" answer has to be
    // forgotten - otherwise a reconnect would type the start directory into a
    // shell that is still booting, without waiting for its prompt.
    this.shellInjected = false
    this.shellType = null

    if (this.canInjectShellIntegration()) {
      this.queue.push({ type: 'shell_integration' })
    } else if (isWin && scripts.length && this.isLocal() && this.getLocalShellType() === 'powershell') {
      // Legacy Windows still needs the startup wait before cd or run scripts.
      this.queue.push({ type: 'wait_for_prompt' })
    }

    scripts.forEach((script, i) => {
      if (script.type === 'expect') {
        this.queue.push(script)
        return
      }
      this.queue.push({
        type: 'delayed_script',
        script: script.script,
        startupDirectory: script.startupDirectory,
        delay: script.delay || 0,
        // Nothing follows the last one, so waiting for the shell to settle
        // would only add latency.
        isLast: i === scripts.length - 1,
        execute: (startupWrite = false) => {
          if (script.script && this.addon) {
            this.addon._sendData(script.script + '\r', startupWrite)
          }
        }
      })
    })

    this.start(token)
  }

  /**
   * Put a shell integration injection at the head of the queue.
   * Inserting - instead of firing it off immediately - keeps it serialized
   * against anything still queued and guarantees a single drain loop.
   */
  enqueueShellIntegration = (sendEnter) => {
    this.queue.unshift({ type: 'shell_integration', sendEnter })
    this.start(this.token)
  }

  // Submitting a password clears the UI flag before authentication finishes.
  // Hold queued input until this connection actually draws a shell prompt.
  pauseForPassword = (addon) => {
    if (addon === this.addon && (this.running || this.queue.length)) {
      this.pausedForPassword = addon
    }
  }

  runExpectSteps = (first, addon, send) => {
    const steps = [first]
    while (this.queue[0]?.type === 'expect') steps.push(this.queue.shift())
    // Validate the whole interaction before sending the command that starts it.
    for (const step of steps) {
      const validPrompt = isExpectText(step.prompt) && step.prompt.trim() && step.prompt.length <= 1024
      if (validPrompt && isExpectText(step.response)) continue
      const field = validPrompt ? 'response' : 'prompt'
      this.warn?.('Invalid ' + field + ' in Expect step ' + step.row + '. Startup stopped.')
      return Promise.resolve(false)
    }
    return new Promise(resolve => {
      let timer
      const state = {
        addon,
        step: steps.shift(),
        steps,
        phase: 'prompt',
        receivedChars: 0,
        waitForShell: this.queue.length > 0,
        finish: (ok) => {
          clearTimeout(timer)
          if (this.expect === state) this.expect = null
          resolve(ok)
        },
        schedule: () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            state.finish(false)
            const where = state.step ? 'at step ' + state.step.row : 'waiting for the shell'
            this.warn?.('Startup Expect timed out ' + where + '. Remaining startup steps were stopped.')
          }, this.expectTimeoutMs)
        }
      }
      this.expect = state
      state.schedule()
      try {
        if (send) {
          send(true)
        } else if (first.useCurrentPrompt && addon.currentPromptLength) {
          // Shell integration or the initial cd may have already drawn the
          // prompt while we waited for idle. Only the first actual step can
          // use that line. Every subsequent step requires fresh output.
          this.onExpectOutput(addon, addon.currentPromptLength)
        }
      } catch {
        state.finish(false)
      }
    })
  }

  onExpectOutput = (addon, chars) => {
    const state = this.expect
    if (!state || state.addon !== addon) return
    if (state.phase === 'shell') {
      state.sawOutput = true
      return
    }
    state.receivedChars += chars
    const matches = state.step && addon.matchesExpectPrompt(state.step.prompt, state.receivedChars)
    if (state.phase === 'matched') {
      if (matches === false) state.finish(false)
      if (matches && state.resumeResponse) {
        queueMicrotask(state.resumeResponse)
        state.resumeResponse = null
      }
      return
    }
    if (state.phase !== 'prompt' || !matches) return
    state.phase = 'matched'
    const respond = () => {
      if (this.expect !== state) return
      const current = addon.matchesExpectPrompt(state.step.prompt, state.receivedChars)
      if (addon !== this.addon || this.isClosed() || current === false) {
        state.finish(false)
        return
      }
      if (current === null) {
        state.resumeResponse = respond
        return
      }
      const { response } = state.step
      // A consecutive Expect must already be listening when we send this response.
      state.step = state.steps.shift()
      state.phase = state.step ? 'prompt' : state.waitForShell ? 'shell' : 'done'
      state.receivedChars = 0
      state.schedule()
      try {
        addon._sendData(response + '\r', true)
      } catch {
        state.finish(false)
        return
      }
      if (state.phase === 'done') state.finish(true)
    }
    queueMicrotask(respond)
  }

  cancelExpect = (addon) => {
    if (this.expect?.addon === addon) this.expect?.finish(false)
  }

  onShellPrompt = () => {
    const addon = this.pausedForPassword
    if (addon && addon === this.addon && !addon.disposed && !addon._passwordPromptDetected) {
      this.pausedForPassword = null
      this.start(this.token)
    }
  }

  // Authentication may have interrupted installation before any OSC hook
  // was installed. Also check the rendered line using the idle-shell rules.
  onOutputParsed = async (addon) => {
    const state = this.expect
    if (state && state.addon === addon && (state.phase === 'prompt' || state.phase === 'matched')) {
      this.onExpectOutput(addon, 0)
      return
    }
    if (state && state.addon === addon && state.phase === 'shell' && state.sawOutput) {
      if (!this.hasStartupPrompt) return
      if (state.checkingShell) {
        state.recheckShell = true
        return
      }
      state.recheckShell = false
      state.checkingShell = true
      const ready = await this.hasStartupPrompt(this.term, { afterExpect: true }).catch(() => false)
      state.checkingShell = false
      if (ready && this.expect === state && addon === this.addon && !addon.disposed) {
        this.pausedForPassword = null
        state.finish(true)
      } else if (state.recheckShell && this.expect === state) {
        this.onOutputParsed(addon)
      }
      return
    }
    if (!addon || this.pausedForPassword !== addon || this.running ||
        addon._passwordPromptDetected || !this.hasStartupPrompt) return
    const token = this.token
    const ready = await this.hasStartupPrompt(this.term).catch(() => false)
    if (ready && token === this.token && this.pausedForPassword === addon) this.onShellPrompt()
  }

  /**
   * Drain the queue one item at a time. Re-entrant calls only push items and
   * return, so two loops can never interleave or race for the same array.
   */
  start = async (token) => {
    if (this.running) {
      return
    }
    this.running = true
    try {
      while (
        !this.isClosed() &&
        token === this.token &&
        this.queue.length > 0
      ) {
        if (this.addon?._passwordPromptDetected) this.pauseForPassword(this.addon)
        if (this.pausedForPassword) break
        const item = this.queue[0]
        if (item.type === 'delayed_script' && item.delay > 0) {
          const addon = this.addon
          await this.waitForScriptDelay(item.delay)
          if (token === this.token && (addon !== this.addon || addon?.disposed)) this.queue = []
          // Recheck the connection and any password prompt before sending.
          item.delay = 0
          continue
        }
        this.queue.shift()
        try {
          await this.runItem(item)
        } catch (error) {
          console.error('[Shell Integration] Error processing queue item:', item.type, error)
        }
      }
    } finally {
      this.running = false
      // A newer queue was built while this loop was still draining (reconnect,
      // config toggle). Pick it up here, otherwise the fresh items would sit
      // in the array with nobody left to run them.
      if (
        !this.isClosed() &&
        token !== this.token &&
        this.queue.length > 0
      ) {
        this.start(this.token)
      } else if (this.pausedForPassword) {
        this.onOutputParsed(this.addon)
      }
    }
  }

  runItem = async (item) => {
    if (this.isClosed() || !this.addon) {
      return
    }
    if (item.type === 'wait_for_prompt') {
      const addon = this.addon
      const token = this.token
      await this.waitForFirstPrompt(addon, { acceptInitialData: true })
      // A new connection may have replaced the addon before rebuilding its queue.
      if (token === this.token && (addon !== this.addon || addon.disposed)) this.queue = []
      return
    }
    if (item.type === 'shell_integration') {
      const addon = this.addon
      const token = this.token
      const result = await this.injectShellIntegration()
      if (this.isClosed() || token !== this.token || addon !== this.addon || addon.disposed) return
      if (result === 'waiting-for-password') {
        this.queue.unshift(item)
        return
      }
      // Request the cwd immediately when SFTP follow was toggled on.
      if (item.sendEnter && this.shellInjected && !this.pausedForPassword &&
          !addon._passwordPromptDetected && !addon._lineHasUnsubmittedInput?.()) {
        addon._sendData('\r')
      }
      // Give the freshly injected prompt a moment to finish drawing before
      // anything is typed into it.
      await this.waitForSettle({ usePrompt: false })
      return
    }
    if (item.type !== 'delayed_script' && item.type !== 'expect') return
    const addon = this.addon
    const token = this.token
    const expect = item.type === 'expect'
      ? item
      : !item.startupDirectory && this.queue[0]?.type === 'expect' && this.queue.shift()
    if (expect) {
      const ok = await this.runExpectSteps(expect, addon, item.execute)
      if (token === this.token && (!ok || addon !== this.addon || addon.disposed)) this.queue = []
      return
    }
    item.execute()
    if (item.isLast) {
      return
    }
    // Never type the next script into a shell that is still busy. Bounded, so
    // a script that never returns can not block the rest of the queue.
    await this.waitForSettle()
  }

  /**
   * Wait until the terminal stops producing output before typing the next
   * queued item. Resolves on whichever comes first:
   *  - a fresh prompt (OSC 633 ;A), when shell integration is active - the
   *    exact "previous command finished" signal
   *  - no output for `idleMs`
   * Always resolves; `timeoutMs` caps it.
   */
  waitForSettle = ({ timeoutMs = settleTimeoutMs, idleMs = settleIdleMs, usePrompt = true } = {}) => {
    const addon = this.addon
    if (this.isClosed() || !addon || !addon.waitForOutputIdle || addon.disposed) {
      return Promise.resolve(false)
    }
    const idle = addon.waitForOutputIdle({ idleMs, timeoutMs })
    if (!usePrompt || !this.cmdAddon || !this.cmdAddon.onPrompt) {
      return idle
    }
    return new Promise((resolve) => {
      let done = false
      let unsubscribe = null
      const finish = (result) => {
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
      unsubscribe = this.cmdAddon.onPrompt(() => finish('prompt'))
      const capTimer = setTimeout(() => finish(false), timeoutMs + 200)
      this.timers.add(capTimer)
      idle.then(quiet => finish(quiet ? 'idle' : false))
    })
  }

  // ---- shell integration ----

  /**
   * Shell integration is a Bourne-shell script typed into the session, so it
   * may only go where a POSIX shell is known to be listening: locally, where
   * we spawned that shell ourselves, or over ssh, where `$SHELL` can be read
   * on an exec channel.
   *
   * Telnet and serial are raw byte pipes to whatever sits on the other end -
   * a Huawei VRP switch, a console server, a UART. Nothing can be probed
   * there, so the old `sh` fallback typed the script into CLIs that cannot
   * run it: the device echoes it, the suppression window freezes the screen
   * until it times out, and the text is then replayed into the scrollback.
   * See issue #4610.
   */
  canInjectShellIntegration = () => {
    const { config, sftpPathFollowSsh } = this.term.props
    const wanted =
      config.showCmdSuggestions ||
      (sftpPathFollowSsh && !this.term.supportsLocalCwd) ||
      (config.restoreTerminalSessionOnReload && this.isRestorable())
    if (this.isSsh()) {
      return !!wanted
    }
    // The server can veto both the spawn hook and the typed fallback, even
    // when the user's PowerShell arguments would normally require the latter.
    if (!this.isLocal() || this.term.sessionEndpoint?.supportsShellIntegration === false) {
      return false
    }
    if (isWin) {
      // Windows: only PowerShell can report its cwd from the prompt, and it is
      // worth doing unconditionally - a ctrl+clicked relative path is resolved
      // against that cwd, so the optional features above must not gate it.
      // `cmd` has no equivalent, so it stays a plain terminal (#4737).
      return this.getLocalShellType() === 'powershell'
    }
    return !!wanted
  }

  /**
   * Inject shell integration commands from client-side.
   * Replaces the server-side `source xxx.xxx` approach; output suppression
   * hides the injection command. Resolves when injection is complete - or
   * when it is given up on, never hangs.
   */
  injectShellIntegration = async () => {
    if (this.shellInjected) {
      return
    }

    const addon = this.addon
    if (!addon) {
      return
    }

    let shellType
    if (this.isLocal()) {
      shellType = this.getLocalShellType()
    } else if (this.isRemoteShell()) {
      shellType = await Promise.race([
        this.detectRemoteShell(this.term.pid),
        new Promise(resolve => {
          setTimeout(() => resolve(''), remoteShellDetectTimeoutMs)
        })
      ])
    }

    // '' means the far side never said what shell it runs: the probe channel
    // was refused, answered with a CLI error banner, or timed out. Guessing
    // `sh` in that case is exactly what typed the script into a switch - skip
    // instead, and let the session stay a plain terminal.
    if (!shellType) {
      return
    }

    // `cmd` is detected only to keep it out: it cannot run any script we have.
    if (!shellIntegrationTypes.has(shellType)) {
      return
    }

    this.shellType = shellType

    // A local PowerShell may already have the integration loaded: the server
    // hands it to the pty as `-NoExit -Command <script>` at spawn time
    // (server/session-local.js), so there is nothing to type here - and typing
    // it is exactly what used to leave the script on screen. The wait still
    // matters: the `cd` and run scripts queued behind this item must not be
    // typed into a shell that is still booting. Both sides ask the same helper,
    // so "the server injected" and "do not type" can not disagree.
    if (this.isSpawnInjectedShell(shellType)) {
      this.shellInjected = true
      await this.waitForFirstPrompt(this.addon)
      return
    }

    // sh/ash only reports cwd via PS1 (no command tracking), so it is only
    // worth injecting when something actually needs the cwd: sftp follow or
    // session restore. Command suggestions alone stay disabled on sh.
    const { config, sftpPathFollowSsh } = this.term.props
    if (
      shellType === 'sh' &&
      !sftpPathFollowSsh &&
      !config.restoreTerminalSessionOnReload
    ) {
      return
    }

    // The connection (or the whole terminal) can go away while
    // detectRemoteShell is in flight. Bail instead of registering callbacks
    // on a dead socket - that is what used to leave the queue, and every run
    // script behind it, waiting forever.
    if (this.isClosed() || this.addon !== addon || addon.disposed) {
      return
    }

    const integrationCmd = getShellIntegrationCommand(shellType)

    return new Promise((resolve) => {
      let done = false
      let gaveUp = false
      let pollTimer = null
      const finish = (result) => {
        if (done) {
          return
        }
        done = true
        clearInterval(pollTimer)
        pollTimer = null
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

      // Wait for initial data (prompt/banner) to arrive before injecting
      addon.onInitialData(() => {
        if (done || this.addon !== addon || addon.disposed) {
          return finish()
        }
        // And then wait for the prompt those bytes were not: see
        // waitForFirstPrompt. Nothing is typed until the shell is actually
        // listening, so no keystroke can sit in the console buffer and be
        // drawn after the suppression window is gone. A remote login banner
        // trickles over the network, so its "quiet" has to be longer - typing
        // into a half-drawn login prompt is how a password ends up in a log.
        this.waitForFirstPrompt(addon, {
          quietMs: this.isRemoteShell() ? 1500 : this.promptReadyQuietMs
        }).then((ready) => {
          if (done || this.addon !== addon || addon.disposed) {
            return finish()
          }
          if (this.pausedForPassword === addon) return finish('waiting-for-password')
          if (!ready || (this.isSsh() && addon._lineHasUnsubmittedInput?.())) {
            // Booting shell, or one that never settles. Skip the injection:
            // a plain terminal is a far better outcome than a screen full of
            // script.
            return finish()
          }
          const startedAt = Date.now()
          // A remote shell answers across the network, so its silence is worth
          // more than a local one's: one slow round trip must not read as "the
          // prompt will never confirm".
          const quietMs = this.isRemoteShell() ? 2500 : injectionQuietMs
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
            if (this.addon !== addon || addon.disposed) {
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
            if (!confirmed && this.pausedForPassword === addon) return finish('waiting-for-password')
            if (!gaveUp && !addon.disposed && confirmed && this.addon === addon) {
              this.shellInjected = true
            }
            finish()
          }, true)
          addon._sendData(integrationCmd)
        })
      })
    })
  }
}

export default StartupQueue
