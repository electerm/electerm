import { loadAttachAddon } from './xterm-loader.js'
import { promptText, stripAnsi } from './automation/strip-ansi.js'

// Cursor-positioning sequences stripped from the head of surviving output
// after a drop. These are either relative (ESC[nA rewinds n rows) or restore
// state saved by content we just discarded (ESC[8 / CSI u); left in place
// they yank the cursor back into already-rendered history and overwrite it.
// Safe leading sequences (colours, erase, cursor visibility, etc.) are kept.
const ESC = String.fromCharCode(27)
const CURSOR_CSI_FINALS = new Set([
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', '`', 'a', 'd', 'e', 'f', 's', 'u'
])
const CURSOR_ESC_FINALS = new Set(['7', '8', 'D', 'E', 'M'])

// Upper bound on output buffered while suppression is active (UTF-16 code
// units). Past this the rest of the hidden output is dropped instead of
// growing the buffer without limit.
const MAX_SUPPRESSED_CHARS = 200000
// Bounded tail of passively received initial output. Used only to recognize
// a network-device CLI before shell integration writes anything.
const MAX_STARTUP_SCREEN_CHARS = 32768
// A 1024-character Expect prompt can also contain terminal styling.
const MAX_RAW_PROMPT_CHARS = 4096

// xterm yields between writes, never in the middle of one. Keep the backlog
// here, where Ctrl+C can skip it, rather than filling xterm's parser queue.
const WRITE_WINDOW = 32 * 1024
const INTERRUPT_TAIL = 4096
const INTERRUPT_BURST_MS = 250

// A streaming TextDecoder does not expose its pending bytes. Track only
// how many continuation bytes the trailing UTF-8 character still needs.
function missingUtf8Bytes (bytes, previous) {
  let i = bytes.length - 1
  while (i >= 0 && bytes.length - i <= 3 && (bytes[i] & 0xc0) === 0x80) i--
  if (i < 0) return Math.max(0, previous - bytes.length)
  const lead = bytes[i]
  if (lead < 0xc2 || lead > 0xf4) return 0
  const size = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4
  return Math.max(0, size - (bytes.length - i))
}

const multibyteEncodings = new Set([
  'utf-16le', 'utf-16be', 'gbk', 'gb18030', 'big5', 'euc-jp', 'euc-kr', 'shift_jis'
])

// ISO-2022-JP stays shifted until ESC ( B. Keep the current shift while
// waiting for a designation, since an unrelated ANSI escape leaves it intact.
const ISO2022_SHIFTS = new Set(['\x1b(J', '\x1b(I', '\x1b$@', '\x1b$B'])
function iso2022State (bytes, previous) {
  let { shifted = false, prefix = '' } = previous
  for (let i = 0; i < bytes.length; i++) {
    if (!prefix) {
      i = bytes.indexOf(0x1b, i)
      if (i < 0) break
    }
    prefix = bytes[i] === 0x1b ? ESC : prefix + String.fromCharCode(bytes[i])
    if (prefix === ESC || prefix === '\x1b(' || prefix === '\x1b$') continue
    if (prefix === '\x1b(B') shifted = false
    else if (ISO2022_SHIFTS.has(prefix)) shifted = true
    prefix = ''
  }
  return shifted || prefix ? { shifted, prefix } : 0
}

const CSI = `(?:${ESC}\\[|\x9b)`
const SCREEN_SWITCH = new RegExp(`${CSI}\\?(?:[0-9]+;)*0*(?:47|1047|1049)(?:;[0-9]+)*[hl]`)
// DECSC/DECRC and their aliases save more than the cursor. They also
// capture charset, origin and wraparound, which depend on earlier output.
const SAVED_CURSOR = new RegExp(`${ESC}[78]|${CSI}(?:[0-9;]*[su]|\\?(?:[0-9]+;)*0*1048(?:;[0-9]+)*[hl])`, 'g')
const MODE_PREFIX = new RegExp(`(?:${ESC}[%()*+./-]?|${CSI}\\??[0-9;]*!?)$`)
// Keep the state needed to interpret the next prompt. Match only known
// controls, never arbitrary strings, queries or cursor save operations.
const MODE_CHANGE = new RegExp([
  `${CSI}(\\??)([0-9;]+)([hl])`,
  `${ESC}c`, // reset to initial state
  `${CSI}!p`, // soft reset
  `${CSI}[0-9;]{0,16}r`, // scrolling margins
  `${ESC}[=>]`, // keypad
  `${ESC}[%()*+./-][0-~]`, // charset designation
  `${ESC}[no|}~]|[\x0e\x0f]` // charset selection
].join('|'), 'g')
const PRIVATE_MODES = new Set([1, 6, 7, 9, 12, 25, 45, 47, 66, 1000, 1002, 1003, 1004, 1006, 1016, 1047, 1049, 2004, 2026, 2031, 9001])

// Preserve the last change per mode, in order (mouse protocols and alternate
// screens share state). A program's cleanup often precedes a large final log.
function restoreModes (skipped) {
  const modes = new Map()
  const remember = (key, sequence) => {
    modes.delete(key)
    modes.set(key, sequence)
  }
  for (const [sequence, flag, params, action] of skipped.matchAll(MODE_CHANGE)) {
    if (sequence === ESC + 'c') {
      modes.clear()
      remember('fullReset', sequence)
    } else if (!params) {
      if (sequence.endsWith('!p')) remember('reset', sequence)
      else if (sequence.startsWith(ESC + '[') || sequence.startsWith('\x9b')) remember('margins', sequence)
      else if (sequence.length === 3) remember('charset' + sequence[1], sequence)
      else if (sequence === ESC + '=' || sequence === ESC + '>') remember('?66', sequence)
      else remember('shift', sequence)
    } else {
      for (const value of params.split(';')) {
        const code = Number(value)
        // DECANM resets all four xterm charsets. Its inverse is a no-op.
        if (flag && code === 2 && action === 'h') remember('defaultCharsets', ESC + '[?2h')
        if (flag ? !PRIVATE_MODES.has(code) : code !== 4 && code !== 20) continue
        const key = flag + code
        remember(key, ESC + '[' + key + action)
      }
    }
  }
  return modes.size ? '\x18' + [...modes.values()].join('') : ''
}

function trimBacklog (text, limit, prefix, maxChars) {
  // Never replay a restore at an invented cursor position. Parse through
  // the last save/restore, then skip only the ordinary log that follows.
  let keep = 0
  for (const match of (prefix + text).matchAll(SAVED_CURSOR)) {
    keep = match.index + match[0].length - prefix.length
  }
  // Continuous cursor animations may never have a safe log tail. Retain
  // the existing hard cap for that case, independently of Ctrl+C.
  if (text.length > maxChars && keep + limit > maxChars) keep = 0
  const { output, dropped } = truncateTerminalOutput(text.slice(keep), limit)
  if (!dropped) return { output: text, dropped }
  const skipped = (keep ? '' : prefix) + text.slice(keep, keep + dropped)
  return { output: text.slice(0, keep) + restoreModes(skipped) + output, dropped }
}

export function isTerminalReport (data) {
  if (typeof data !== 'string' || !data.startsWith(ESC)) return false
  const report = data.slice(1)
  // xterm answers queries via onData while parsing the write. Match only
  // complete replies so keys, pastes and mixed input still cancel Expect.
  if (report.startsWith('[')) {
    const csi = report.slice(1)
    return /^(?:[IO]|0n|\??\d+;\d+R|\?(?:1;2|6)c|>\d+;\d+;\d+c)$/.test(csi) ||
      /^(?:\??\d+;\d+\$y|\?997;\d+n|\?\d+u|[468];\d+;\d+t)$/.test(csi)
  }
  if (!report.endsWith(ESC + '\\')) return false
  const payload = report.slice(0, -2)
  return /^\](?:1[012]|4;\d+);rgb:[\da-f]{2,4}(?:\/[\da-f]{2,4}){2}$/i.test(payload) ||
    /^P(?:>\|xterm\.js\([\w.-]+\)|0\$r|1\$r[\d; "]+[mpqr])$/.test(payload)
}

// OSC 633 frames are recognised as a stream, not per chunk: the pty splits
// output at arbitrary byte boundaries, so the prefix, the payload and the
// terminator (BEL or ST) can each land in a different chunk. A chunk-local
// prefix search both missed valid frames split inside the prefix and accepted
// an unterminated prefix as "integration confirmed".
const OSC633_PREFIX = ESC + ']633;'
// Bound on the partial-frame tail carried across chunks, and on how far ahead
// a terminator is looked for. A "frame" longer than this is garbage, not a
// cwd report; carrying it without limit would grow the buffer forever.
const MAX_OSC633_CARRY = 8192

function submitsInput (data) {
  return typeof data === 'string' && (data.endsWith('\r') || data.endsWith('\n') || data.endsWith('\x03'))
}

// A trigger can reply before the closing bytes of a styling sequence arrive.
// Both prompt detection and the input gate must see the same visible text.
function visiblePromptText (raw) {
  return stripAnsi(promptText(raw).text).trim()
}

function ansiSequenceEnd (str, start) {
  const type = str[start + 1]
  if (!type) {
    return -1
  }
  if (type === '[') {
    for (let i = start + 2; i < str.length; i++) {
      const code = str.charCodeAt(i)
      if (code >= 0x40 && code <= 0x7e) {
        return i + 1
      }
    }
    return -1
  }
  if (type === ']' || type === 'P' || type === '^' || type === '_') {
    for (let i = start + 2; i < str.length; i++) {
      if (str.charCodeAt(i) === 7) {
        return i + 1
      }
      if (str[i] === ESC && str[i + 1] === '\\') {
        return i + 2
      }
    }
    return -1
  }
  for (let i = start + 1; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0x30 && code <= 0x7e) {
      return i + 1
    }
    if (code < 0x20 || code > 0x2f) {
      return start + 2
    }
  }
  return -1
}

export function stripLeadingCursorOps (str) {
  let index = 0
  let safePrefix = ''
  while (index < str.length) {
    if (str[index] === '\r') {
      index += 1
      continue
    }
    if (str[index] !== ESC) {
      break
    }
    const end = ansiSequenceEnd(str, index)
    if (end < 0) {
      break
    }
    const type = str[index + 1]
    const final = str[end - 1]
    const isCursorOp = type === '['
      ? CURSOR_CSI_FINALS.has(final)
      : CURSOR_ESC_FINALS.has(type)
    if (!isCursorOp) {
      safePrefix += str.slice(index, end)
    }
    index = end
  }
  return safePrefix + str.slice(index)
}

function startAfterPartialAnsi (str, start) {
  if (start <= 0) {
    return start
  }
  const esc = str.lastIndexOf(ESC, start - 1)
  const newline = str.lastIndexOf('\n', start - 1)
  if (esc <= newline) {
    return start
  }
  const end = ansiSequenceEnd(str, esc)
  return end < 0 || end > start ? Math.max(start, end < 0 ? str.length : end) : start
}

function truncationMarker (dropped) {
  const kb = Math.round(dropped / 1024)
  // Cancel unfinished controls, close any OSC 8 link and reset log colors
  // before writing the marker and prompt. SGR 0 alone leaves links active.
  return `\x18\x1b]8;;\x1b\\\x1b[0m\r\n...[electerm] output truncated, ${kb}K skipped...\r\n`
}

export function truncateTerminalOutput (str, maxChars) {
  if (str.length <= maxChars) {
    return { output: str, dropped: 0 }
  }
  if (maxChars < truncationMarker(str.length).length) {
    return { output: '', dropped: str.length }
  }
  let marker = truncationMarker(str.length - maxChars)
  let output = ''
  let dropped = str.length
  for (let i = 0; i < 3; i++) {
    const payloadBudget = Math.max(0, maxChars - marker.length)
    let start = Math.max(0, str.length - payloadBudget)
    const newline = str.indexOf('\n', start)
    if (newline >= 0 && newline < str.length - 1) {
      start = newline + 1
    } else {
      start = startAfterPartialAnsi(str, start)
      if (start > 0 && str.charCodeAt(start) >= 0xdc00 && str.charCodeAt(start) <= 0xdfff) {
        start += 1
      }
    }
    output = stripLeadingCursorOps(str.slice(start))
    dropped = str.length - output.length
    const nextMarker = truncationMarker(dropped)
    if (nextMarker === marker && marker.length + output.length <= maxChars) {
      break
    }
    marker = nextMarker
  }
  if (marker.length + output.length > maxChars) {
    output = output.slice(marker.length + output.length - maxChars)
    dropped = str.length - output.length
    marker = truncationMarker(dropped)
  }
  return {
    output: (marker + output).slice(0, maxChars),
    dropped
  }
}

export default class AttachAddonCustom {
  constructor (term, socket, isWindowsShell) {
    this.term = term
    this.socket = socket
    this.isWindowsShell = isWindowsShell
    this.outputSuppressed = false
    this.suppressedData = []
    this.suppressedChars = 0
    this._startupOutput = ''
    // Partial OSC 633 frame carried across chunks while suppression is active.
    this._osc633Carry = ''
    this.suppressTimeout = null
    this.onSuppressionEndCallback = null
    this.hasReceivedInitialData = false
    this.onInitialDataCallback = null
    this._bidirectional = true
    this._disposables = []
    this._socket = socket
    this.decoder = new TextDecoder('utf-8')
    this._lastDataTime = Date.now()
    this._lastInputTime = Date.now()
    // Set for the lifetime of the connection; every async helper below
    // bails out on it so a disposed addon can never leave a pending promise
    // (and the startup queue waiting on it) hanging.
    this.disposed = false
    this._keepaliveTimer = null
    this._keepaliveInterval = 3000
    // Characters typed on the current command line and not yet submitted.
    // Only a hint: the keepalive decision is made against the terminal buffer
    // (see _lineHasUnsubmittedInput), because escape sequences put text on the
    // line without sending a printable character.
    this._pendingInputLength = 0
    // Set by an escape sequence (cursor keys, history recall, bracketed paste)
    // until the line is submitted or cleared: from then on the byte count above
    // can not be trusted, because Up can recall a whole command.
    this._pendingInputUnknown = false
    // The command line as the shell last drew it with nothing typed on it:
    // { row, length }. Captured after output is parsed, so the keepalive can
    // ask the screen "is there anything past the prompt?" instead of guessing
    // from keystrokes.
    this._lineBaseline = null
    this._lastOutputLine = ''
    this._outputLineTruncated = false
    this._authPromptAbove = false
    this._awaitingOutput = false
    this._passwordPromptDetected = false
    this._startupAuthInputActive = false
    this._pendingEchoCheck = null
    this._echoCheckTimer = null
    // Write coalescing: terminal output is buffered and flushed on a short
    // timer so that heavy bursts (e.g. `yum install` download progress, which
    // rewrites the same line with \r + clear-line thousands of times per
    // second) collapse into a few term.write() calls per frame instead of
    // blocking the main thread on every WebSocket message.
    this._writeBuffer = []
    this._bufferChars = 0
    this._pendingWrite = null
    // Upper bound since the last completed batch. Older callbacks can be
    // replayed by resize, so only the newest one releases the window.
    this._inFlight = 0
    this._interruptUntil = 0
    this._repeatInterruptUntil = 0
    this._screenWrite = null
    this._modePrefix = ''
    this._flushScheduled = false
    this._flushTimer = null
    // Coalesce arriving packets. Already queued text drains at parser speed.
    // 16ms ~= one frame; low enough that interactive echo feels instant,
    // high enough to merge a multi-MB/s flood into ~60 writes/s.
    this._flushIntervalMs = 16
    // Time of the last actual flush. Drives the interactive fast path in
    // _enqueueWrite: output arriving after an idle gap (keystroke echo,
    // command result) is flushed immediately instead of paying the
    // coalescing delay. 0 = the first chunk ever flushes immediately.
    this._lastFlushTime = 0
    // Soft cap on buffered-but-unflushed characters (UTF-16 code units, not
    // bytes — see _enqueueWrite). Under a sustained flood the producer outruns
    // the renderer; once pending output exceeds this we drop the OLDEST data
    // (preserving the newest, visible tail and the line currently being
    // rewritten). Normal interactive output is many orders of magnitude
    // smaller and is never dropped.
    //
    // 2M, up from 256K: TUI apps (claude, codex, ...) repaint by rewinding
    // with ESC[nA, and Ink-style rewinds reach 50+ rows. At 256K the cap was
    // tripped routinely by ordinary TUI output, and dropping out of the middle
    // of such a stream corrupted the screen — surviving frames still carried
    // rewinds that then pointed at output we never wrote (see
    // _dropOldestUntil, which now strips them). 2M is ~200 full-screen
    // repaints of a 200x50 terminal, so only genuinely runaway output (yes,
    // `cat` of a huge file) trips it.
    this._maxBufferChars = 2 * 1024 * 1024
    this._droppedChars = 0
    this._droppedWarned = false
    // Automation taps: subscribers receive the decoded string BEFORE write
    // coalescing (see writeToTerminal). Suppressed output never reaches taps.
    this._dataTaps = new Set()
  }

  addDataTap = (fn) => {
    this._dataTaps.add(fn)
    return () => {
      this._dataTaps.delete(fn)
    }
  }

  _captureStartupInput = (data, { startupWrite = false, fromTerminal = false, report = false } = {}) => {
    const pane = this.term?.parent
    const queue = pane?.startupQueue
    const gated = queue?.inputGate?.isActive(this)
    if (!gated && queue?.pausedForPassword !== this) return false
    // 用户名和部分 OTP 会回显，开始输入后整行仍属认证，直到提交或中断。
    if (!startupWrite && !report && (this._passwordPromptDetected || this._isAuthPrompt())) {
      this._startupAuthInputActive = true
    }
    if (!gated) return false
    const suppressBroadcast = !!(pane.sendingBatchInput || !pane.isActiveTerminal?.() || !pane.props?.broadcastInput)
    const held = queue.inputGate.capture(this, data,
      startupWrite || report || this._startupAuthInputActive, {
        fromTerminal,
        suppressBroadcast,
        broadcastTargets: !suppressBroadcast ? pane.getBroadcastTargets?.() : undefined
      })
    if (held && queue.pausedForPassword === this) queue.warnAuthPause(this)
    return held
  }

  // ConPTY can discard type-ahead while PowerShell takes the console back
  // from the interrupted child. Wait for its next OSC 633;A, with a short
  // fallback for nested programs that handle Ctrl+C and keep running.
  _waitForPowerShell = () => {
    const tracker = this.term?.parent?.cmdAddon
    const socket = this._socket
    if (!this.isWindowsShell || !tracker?.powerShellVersion || socket.attached === false) return
    const port = socket.port
    const pending = []
    const repeated = Date.now() < this._repeatInterruptUntil
    this._repeatInterruptUntil = this._interruptUntil
    const finish = (cancel = false) => {
      clearTimeout(timer)
      unsubscribe?.()
      this._cancelInterruptInput = null
      this.holdInterruptInput = null
      this._interruptUntil = 0
      if (cancel || this.disposed || socket.readyState !== 1 || socket.port !== port) return
      for (const { data, send } of pending) send(data)
    }
    const timer = setTimeout(finish, INTERRUPT_BURST_MS)
    // Two rapid interrupts can redraw the prompt several times. ConPTY
    // discards input between redraws, so use the timeout for repeats.
    let unsubscribe
    this._cancelInterruptInput = () => finish(true)
    this.holdInterruptInput = (data, send) => {
      if (data === '\x03' || socket.port !== port || socket.attached === false) {
        finish(true)
        return false
      }
      if (isTerminalReport(data)) return false
      pending.push({ data, send })
      return true
    }
    // An earlier prompt may still be waiting in xterm's parser queue.
    if (!repeated) {
      const hold = this.holdInterruptInput
      this._drainOutput(() => {
        if (this.holdInterruptInput === hold && !unsubscribe) unsubscribe = tracker.onPrompt(finish)
      })
    }
  }

  _initBase = async () => {
    const AttachAddon = await loadAttachAddon()
    const base = new AttachAddon(this._socket, { bidirectional: this._bidirectional })
    this._sendData = (data, startupWrite = false, fromTerminal = false) => {
      if (this._socket.moving) return false
      // Upstream sends query replies while parsing output; never hold them behind the input gate.
      const report = this._pendingWrite ? isTerminalReport(data) : data === ESC + '[I' || data === ESC + '[O'
      if (this._captureStartupInput(data, { startupWrite, fromTerminal, report })) return
      // 快捷命令也会使旧提示符失效；回显到达前不得据此再次注入。
      if (!startupWrite && !fromTerminal && !report) {
        this._lastInputTime = Date.now()
        this._trackPendingInput(data)
      }
      if (!startupWrite) {
        if (typeof data === 'string' && data && !report) {
          // Quick commands and word-motion shortcuts bypass xterm's onData.
          // Include them in the same line used to recognize delayed SSH echoes.
          const pane = this.term?.parent
          if (!fromTerminal && pane?.isSsh?.()) {
            if (submitsInput(data) || data.endsWith('\x15')) pane.resetTypedLine()
            else if (!this._passwordPromptDetected && (data.startsWith(ESC) || !/\p{Cc}/u.test(data))) pane.handleInputEvent(data)
          }
          const queue = pane?.startupQueue
          queue?.onUserInput?.(this, data)
          queue?.cancelExpect?.(this)
        }
        if (submitsInput(data)) this._awaitingOutput = true
        // A multiline paste can run its first line while the last line is
        // still being edited. Bracketed paste waits for a separate Enter.
        if (this._interruptUntil && !this.holdInterruptInput &&
            typeof data === 'string' && /[\r\n]/.test(data) &&
            !(data.startsWith(ESC + '[200~') && data.endsWith(ESC + '[201~'))) {
          if (Date.now() < this._interruptUntil) this._socket.markInputBoundary?.()
          this._interruptUntil = 0
        }
        // Capture this before sending. A second Ctrl+C cancels held
        // PowerShell input, but the previous flood may still be in transit.
        const interrupt = data === '\x03' && (this._inFlight + this._bufferChars >= WRITE_WINDOW ||
          this._socket.pendingInputBoundaries || Date.now() < Math.max(this._interruptUntil, this._repeatInterruptUntil))
        base._sendData(data)
        if (interrupt && this._canInterruptOutput()) {
          if (this._bufferChars >= WRITE_WINDOW) this._dropOldestUntil(INTERRUPT_TAIL)
          // Desktop SSH tags the exact backlog. Only unpaced transports need
          // a grace period for packets still in transit after the interrupt.
          if (!this._socket.canInterruptOutput) {
            this._interruptUntil = Date.now() + INTERRUPT_BURST_MS
            this._waitForPowerShell()
          }
        }
      }
      if (submitsInput(data)) {
        this._startupAuthInputActive = false
        this._authPromptAbove = false
        // Keyboard, saved passwords and automation triggers share this write.
        // A response with its own Enter submits the same line as a typed Enter.
        if (this._passwordPromptDetected) {
          this._lastInputTime = Date.now()
          this._pendingInputLength = 0
          this._pendingInputUnknown = false
          this._passwordPromptDetected = false
          this.term?.parent?.onPasswordPromptCancelled?.()
        }
        this._lastOutputLine = ''
        this._outputLineTruncated = false
        this._pendingEchoCheck = null
        clearTimeout(this._echoCheckTimer)
        this._echoCheckTimer = null
      }
      // Reset the line before an Expect write so a prompt can arrive immediately.
      if (startupWrite) {
        this._awaitingOutput = true
        this.term?.parent?.startupQueue?.onStartupWrite?.(this, data)
        base._sendData(data)
      }
    }
  }

  onInitialData = (callback) => {
    if (this.disposed) {
      // Never let a caller wait on a dead connection.
      return
    }
    if (this.hasReceivedInitialData) {
      callback()
    } else {
      this.onInitialDataCallback = callback
    }
  }

  // Timestamp of the last chunk that arrived from the shell, updated even
  // while output is suppressed. This is what "has the terminal gone quiet?"
  // is measured against.
  getLastOutputTime = () => {
    return this._lastDataTime
  }

  getStartupOutput = () => {
    return this._startupOutput
  }

  /**
   * Resolve once the shell has produced no output for `idleMs`.
   * Used to pace queued startup work (shell integration injection, run
   * scripts) so the next command is never typed into a shell that is still
   * drawing the previous prompt - that race is what made run scripts get
   * dropped when sftp path following was on.
   * Never rejects and never hangs: resolves false on timeout or when the
   * connection is gone.
   */
  waitForOutputIdle = ({ idleMs = 400, timeoutMs = 3000 } = {}) => {
    if (this.disposed || !this.term) {
      return Promise.resolve(false)
    }
    return new Promise((resolve) => {
      let done = false
      const finish = (result) => {
        if (done) {
          return
        }
        done = true
        clearInterval(pollTimer)
        clearTimeout(capTimer)
        resolve(result)
      }
      const step = Math.max(50, Math.min(idleMs, 200))
      const pollTimer = setInterval(() => {
        if (this.disposed || !this.term) {
          return finish(false)
        }
        if (Date.now() - this._lastDataTime >= idleMs) {
          finish(true)
        }
      }, step)
      const capTimer = setTimeout(() => finish(false), Math.max(idleMs, timeoutMs))
    })
  }

  startOutputSuppression = (timeout = 3000, onEnd = null, discardOnTimeout = false) => {
    if (this.disposed) {
      onEnd?.()
      return
    }
    // A suppression may already be running (e.g. the 500ms keepalive one).
    // Starting another must end it first - otherwise its timer stays armed
    // and fires in the middle of the new window, ending it early and
    // flushing half-collected output (the shell integration echo) to screen.
    if (this.suppressTimeout) {
      this.stopOutputSuppression(true)
    }
    this.outputSuppressed = true
    this.suppressedData = []
    this.suppressedChars = 0
    this._osc633Carry = ''
    // Remember the line the prompt occupied. Nothing visible is written during
    // the window, so if the same line is still intact when the shell reports
    // its cwd, the integration's prompt repaint can replace it in place
    // instead of starting a second, identical prompt line.
    this._suppressionLine = this._readInputLine()
    this.onSuppressionEndCallback = onEnd
    this.suppressTimeout = setTimeout(() => {
      if (!discardOnTimeout) {
        console.warn('[AttachAddon] Output suppression timeout reached, resuming')
      }
      this.stopOutputSuppression(discardOnTimeout)
    }, timeout)
  }

  // `confirmed` tells the end callback *why* the window closed: true only
  // when OSC 633 output proved the shell integration is live. A timeout, a
  // dispose or a replaced window passes false - the caller must not read
  // those as "injection succeeded" (a failed injection marked successful is
  // never retried, and SFTP follow stays dead for the whole session).
  stopOutputSuppression = (discard = true, confirmed = false) => {
    if (this.suppressTimeout) {
      clearTimeout(this.suppressTimeout)
      this.suppressTimeout = null
    }
    if (discard && this.outputSuppressed) {
      // Discarded command echo must never become a startup prompt.
      this._lastOutputLine = ''
      this._outputLineTruncated = false
    }
    this.outputSuppressed = false
    this._osc633Carry = ''
    this._suppressionLine = null

    const pending = this.suppressedData
    this.suppressedData = []
    this.suppressedChars = 0
    if (!discard && pending.length > 0 && this.term) {
      for (const data of pending) {
        this.writeToTerminalDirect(data)
      }
    }

    if (this.onSuppressionEndCallback) {
      const callback = this.onSuppressionEndCallback
      this.onSuppressionEndCallback = null
      callback(confirmed)
    }
  }

  activate = async (terminal = this.term) => {
    await this._initBase()
    this._disposables.push(this.addSocketListener(this._socket, 'message', this.onMsg))
    if (this._socket.route === 'terminals') {
      this._socket.onTerminalDrain = this._drainOutput
      if (terminal.parent?.isSsh?.()) this._socket.canInterruptOutput = this._canInterruptOutput
    }

    if (this._bidirectional) {
      // Modified F3 and a cursor position report can have identical bytes.
      // A key event is unambiguous even while an xterm write is pending.
      if (terminal.onKey) {
        this._disposables.push(terminal.onKey(() => terminal.parent?.startupQueue?.cancelExpect?.(this)))
      }
      this._disposables.push(terminal.onData((data) => this.sendToServer(data)))
      this._disposables.push(terminal.onBinary((data) => this.sendToServer(new Uint8Array(data))))
    }

    this._disposables.push(this.addSocketListener(this._socket, 'close', () => this.dispose()))
    this._disposables.push(this.addSocketListener(this._socket, 'error', () => this.dispose()))
  }

  // xterm's active buffer can lag behind received data. Keep screen changes
  // intact until the parser catches up, including a mode split across frames.
  _canInterruptOutput = (incoming = '') => !!this.term && this.term.buffer?.active?.type !== 'alternate' &&
    !this._screenWrite && !this.term.parent?.onZmodem && !this.outputSuppressed &&
    !SCREEN_SWITCH.test(this._modePrefix + this._writeBuffer.join('') + incoming)

  onMsg = (ev) => {
    if (typeof ev.data === 'string') {
      try {
        const msg = JSON.parse(ev.data)
        if (msg.action === 'session-exit') {
          // The socket closes immediately afterwards, cancelling the timer.
          clearTimeout(this._flushTimer)
          this._flushWrites(true)
          return
        }
        if (msg.action === 'serial-encoding') {
          this.decoder = new TextDecoder(msg.encode)
          return
        }
        const controlActions = [
          'zmodem-event',
          'trzsz-event',
          'xmodem-event',
          // serial line status, see session/serial-control.jsx
          'serial-event',
          'local-cwd',
          'local-cwd-response'
        ]
        if (controlActions.includes(msg.action)) {
          return
        }
      } catch (e) {}
    }

    this._lastDataTime = Date.now()
    this.writeToTerminal(ev.data, ev.interrupted)
  }

  static passwordPromptPatterns = [
    // The keyword must start a token (or the line), not be the last word of a
    // path: `PS C:\src\password>` and `me@host:~/password>` are prompts.
    /(?:^|[\s[(<])password\s*[:\]>]\s*$/i,
    /\[sudo\]\s*password\s+for\s+\S+\s*:\s*$/i,
    /enter\s+passphrase/i,
    /enter\s+password/i,
    /密码[：:]\s*$/,
    /パスワード[：:]\s*$/,
    /mot de passe\s*[:\]]\s*$/i,
    /passwort[:\]]\s*$/i,
    /contraseña[:\]]\s*$/i
  ]

  // Authentication prompts that are not a plain "Password:" line - an OTP,
  // a passcode, a one-time code, a login name. They must not wait behind the
  // startup-directory input hold: a login challenge has a short lifetime, and
  // an unsent response times out. Deliberately separate from the password
  // patterns above, which also drive the password dropdown UI. Same token
  // boundary rule: a path that ends in `login>` is a shell prompt.
  static authPromptPattern =
    /(?:^|[\s[(<])(?:passcode|one[- ]time\s+(?:password|code)|verification\s+code|authenticator\s+code|security\s+code|enter\s+code|otp|mfa|2fa|two[- ]factor|token|pin|login|username|senha|пароль|wachtwoord)\s*[:\]>]\s*$/i

  _isAuthPrompt = () => this._authPromptAbove || !!this._authPromptKind(visiblePromptText(this._lastOutputLine))

  _authPromptKind = (line) => {
    // A PowerShell prompt can legitimately end in a directory named `login`
    // or `password`; it is never an authentication challenge.
    if (!line || /^PS\s+[A-Za-z]:[\\/]/.test(line)) {
      return ''
    }
    if (AttachAddonCustom.passwordPromptPatterns.some(p => p.test(line))) return 'password'
    return AttachAddonCustom.authPromptPattern.test(line) ? 'challenge' : ''
  }

  _readAuthPrompt = (str) => {
    // Extract last non-empty line from the output
    const lines = str.split(/\r?\n|\r/)
    lines[0] = this._lastOutputLine + lines[0]
    // The pty can split even the word "Password" between two messages.
    // Keep a bounded tail of the unfinished line, including its whitespace.
    const tail = lines[lines.length - 1]
    this._outputLineTruncated = tail.length > MAX_RAW_PROMPT_CHARS || (lines.length === 1 && this._outputLineTruncated)
    this._lastOutputLine = tail.slice(-MAX_RAW_PROMPT_CHARS)
    for (let i = lines.length - 1; i >= 0; i--) {
      // 按可见文字匹配密码，保留原始带样式文本用于显示和跨块拼接。
      // Cursor visibility and erase controls are meaningful to Expect but
      // don't make an otherwise blank input field a new prompt.
      const line = visiblePromptText(lines[i])
      if (line) {
        // Some login programs put the input field on the following line.
        // Preserve the challenge across blank chunks without changing the
        // raw cursor line used by Expect.
        const kind = this._authPromptKind(line)
        this._authPromptAbove = i < lines.length - 1 && !!kind
        return kind ? { raw: lines[i], password: kind === 'password' } : null
      }
    }
    return null
  }

  get currentPromptLength () {
    return this._lastOutputLine.length
  }

  matchesExpectPrompt = (prompt, receivedChars) => {
    if (this.disposed || this.outputSuppressed || this.socket.readyState !== 1 ||
        this._pendingInputLength || this._pendingInputUnknown || this._outputLineTruncated || !receivedChars) return false
    // The raw line can already be on a different screen than xterm's last
    // parsed write. Wait for the callback of the newest batch before replying.
    if (this._bufferChars || this._pendingWrite) return null
    if (this.term?.buffer?.active?.type === 'alternate') return false
    const raw = this._lastOutputLine
    const { text: line, incomplete } = promptText(raw)
    if (/\p{Cc}/u.test(line.replaceAll('\t', ''))) return false
    // Count only text received while this step was listening, even if a
    // styling sequence straddled that boundary.
    const old = raw.slice(0, Math.max(0, raw.length - receivedChars))
    const oldText = promptText(old).text
    if (!line.slice(oldText.length).includes(prompt)) return false
    // Wait for the final byte before deciding whether a control is harmless.
    return incomplete ? null : true
  }

  _onEchoCheckTimeout = () => {
    // No echo received within timeout → confirms password mode
    this._pendingEchoCheck = null
  }

  _handleEchoDetection = (str) => {
    if (this._pendingEchoCheck) {
      // Server sent data back while we were waiting → echo is ON → not password
      if (str.includes(this._pendingEchoCheck.char)) {
        this._passwordPromptDetected = false
        this._lastOutputLine = ''
        this._outputLineTruncated = false
        clearTimeout(this._echoCheckTimer)
        this._pendingEchoCheck = null
        this._echoCheckTimer = null
        // Cancel the password dropdown if it was shown
        this.term?.parent?.onPasswordPromptCancelled?.()
      }
    }
  }

  // Find the first complete OSC 633 frame in `buf` - prefix, payload and
  // terminator (BEL or ST). A bare prefix proves nothing: the sequence may be
  // split across chunks, or never terminate at all. `hasCwd` is true only when
  // some complete frame in `buf` carries a non-empty `P;Cwd=` payload: that is
  // what proves the prompt hook is live AND reporting a path. A lone prompt
  // marker (`A`) ends the hiding window (the hook is talking) but does not
  // confirm the injection - the two questions are deliberately separate.
  _findOsc633Frame = (buf) => {
    let start = -1
    let lastEnd = 0
    let hasCwd = false
    let at = buf.indexOf(OSC633_PREFIX)
    while (at !== -1) {
      const payloadStart = at + OSC633_PREFIX.length
      const limit = Math.min(buf.length, payloadStart + MAX_OSC633_CARRY)
      let end = -1
      for (let i = payloadStart; i < limit; i++) {
        const ch = buf[i]
        if (ch === '\x07') {
          end = i + 1
          break
        }
        if (ch === ESC && buf[i + 1] === '\\') {
          end = i + 2
          break
        }
        // Control bytes aren't path data. In particular, ESC, CAN and SUB
        // interrupt this OSC before a subsequent sequence's terminator.
        if (ch < ' ' || (ch >= '\x7f' && ch <= '\x9f')) break
      }
      if (end !== -1) {
        if (start === -1) start = at
        lastEnd = end
        const payload = buf.slice(payloadStart, end - (buf[end - 1] === '\\' ? 2 : 1))
        if (payload.startsWith('P;Cwd=') && payload.length > 'P;Cwd='.length) {
          hasCwd = true
        }
      }
      at = buf.indexOf(OSC633_PREFIX, at + 1)
    }
    return start === -1 ? null : { start, lastEnd, hasCwd }
  }

  // The tail of `buf` that may be the beginning of an OSC 633 frame whose
  // rest has not arrived yet: an unterminated prefix, or a proper prefix of
  // the prefix itself (the chunk ended mid-`ESC]633;`). Carried into the next
  // chunk so a frame split at any byte boundary is still recognised.
  _osc633PartialTail = (buf) => {
    const i = buf.lastIndexOf(OSC633_PREFIX)
    if (i !== -1 && buf.length - i <= MAX_OSC633_CARRY) {
      return buf.slice(i)
    }
    for (let n = Math.min(OSC633_PREFIX.length - 1, buf.length); n > 0; n--) {
      if (buf.endsWith(OSC633_PREFIX.slice(0, n))) {
        return buf.slice(buf.length - n)
      }
    }
    return ''
  }

  writeToTerminalDirect = (data) => {
    const { term } = this
    if (!term || term.parent?.onZmodem) {
      return
    }
    return this._writeWithBaseline(data)
  }

  _writeWithBaseline = (data) => {
    // A synchronous resize can replay earlier xterm callbacks. Only the
    // newest write can confirm that the screen matches the current raw line.
    const parsed = () => {
      if (this._screenWrite === parsed) this._screenWrite = null
      if (this._pendingWrite !== parsed) return
      this._pendingWrite = null
      this._inFlight = 0
      if (this._bufferChars) {
        // A synchronous resize can still be walking xterm's write queue.
        queueMicrotask(() => {
          if (!this._flushScheduled && !this._pendingWrite && this._bufferChars) this._flushWrites()
        })
      } else {
        this._recordLineBaseline()
      }
    }
    const previous = this._pendingWrite
    const previousScreen = this._screenWrite
    const prefix = this._modePrefix
    const text = prefix + data
    if (SCREEN_SWITCH.test(text)) this._screenWrite = parsed
    this._modePrefix = text.slice(-64).match(MODE_PREFIX)?.[0] || ''
    this._inFlight += data.length
    this._pendingWrite = parsed
    try {
      return this.term.write(data, parsed)
    } catch (error) {
      // Rejected writes never get a callback. Don't stall later output.
      if (this._pendingWrite === parsed) {
        this._pendingWrite = previous
        this._screenWrite = previousScreen
        this._modePrefix = prefix
        this._inFlight -= data.length
      }
      throw error
    }
  }

  writeToTerminal = (data, interrupted = false) => {
    const { term } = this
    if (term.parent?.onZmodem) {
      return
    }

    if (!this.hasReceivedInitialData) {
      this.hasReceivedInitialData = true
      if (this.onInitialDataCallback) {
        const callback = this.onInitialDataCallback
        this.onInitialDataCallback = null
        setTimeout(callback, 0)
      }
    }

    // Decode once, synchronously. The previous implementation routed binary
    // chunks through `new Blob()` + `FileReader.readAsArrayBuffer()` and decoded
    // in an async `onRead` callback; that async round-trip (plus a per-chunk
    // Blob allocation) showed up in the profile and fragmented main-thread work.
    // We already hold a TextDecoder, so decode inline like the suppression path.
    let str = data
    if (typeof data !== 'string') {
      try {
        // Decode in streaming mode: slow SSH servers (e.g. embedded router
        // CLIs) often deliver a multi-byte UTF-8 char (CJK = 3 bytes) split
        // across TCP segments, and the server-side idle fast path may forward
        // the first segment immediately. Without { stream: true } the decoder
        // would turn each partial fragment into U+FFFD instead of carrying the
        // trailing bytes over to the next chunk and reassembling the char.
        const bytes = new Uint8Array(data)
        const { decoder } = this
        const desktop = this._socket.route === 'terminals'
        if (this._trackedDecoder !== decoder) {
          this._decoderPending = 0
          this._trackedDecoder = decoder
        }
        if (desktop && bytes.length && multibyteEncodings.has(decoder.encoding)) {
          // Let the actual decoder decide if the last byte completes a
          // character. Never flush it to check, which would lose its carry
          // on cancellation. An invalid sequence is ambiguous, so wait.
          const prefix = bytes.length > 1 ? decoder.decode(bytes.subarray(0, -1), { stream: true }) : ''
          const last = decoder.decode(bytes.subarray(-1), { stream: true })
          this._decoderPending = !last || last.includes('\ufffd')
          str = prefix + last
        } else {
          // A split ANSI escape can make the ISO decoder throw even in
          // nonfatal mode. Consume its prefix in the tracker either way.
          if (desktop && decoder.encoding === 'iso-2022-jp') this._decoderPending = iso2022State(bytes, this._decoderPending)
          str = decoder.decode(bytes, { stream: true })
          if (desktop && decoder.encoding === 'utf-8') this._decoderPending = missingUtf8Bytes(bytes, this._decoderPending)
        }
      } catch (e) {
        str = ''
      }
    }

    if (!this.outputSuppressed && str) {
      this._startupOutput = (this._startupOutput + str).slice(-MAX_STARTUP_SCREEN_CHARS)
    }

    if (!this.outputSuppressed) this._handleEchoDetection(str)
    let tapData = str
    if (interrupted && str.length >= WRITE_WINDOW && this._canInterruptOutput(str)) {
      // Decode the whole snapshot for automation and split UTF-8 characters,
      // but don't split millions of stale lines to find the latest prompt.
      const prefix = (this._modePrefix + this._writeBuffer.join('')).slice(-64).match(MODE_PREFIX)?.[0] || ''
      const { output, dropped } = trimBacklog(str, INTERRUPT_TAIL, prefix, this._maxBufferChars)
      this._droppedChars += dropped
      str = output
    }
    const challenge = this._readAuthPrompt(str)
    // A query or a color change leaves the pre-submission prompt on screen.
    // Inspect the assembled line so a split control cannot count as text.
    if (this._awaitingOutput && !this.outputSuppressed &&
        /[^\s\p{Cc}]/u.test(visiblePromptText(this._lastOutputLine))) {
      this._awaitingOutput = false
    }
    // Latch MFA and username challenges before echoed characters change
    // the line or an immediate response clears it. Only a prompt resumes cd.
    const queue = term.parent?.startupQueue
    if (challenge && !challenge.password && queue && (queue.running || queue.queue?.length)) {
      queue.pauseForChallenge(this)
    }
    if (challenge?.password && !this._passwordPromptDetected) {
      this._passwordPromptDetected = true
      term.parent?.invalidateImagePaste?.()
      queue?.pauseForPassword(this)
      setTimeout(() => {
        if (this._passwordPromptDetected) this.term?.parent?.onPasswordPromptDetected?.()
      }, 100)
    }
    if (challenge && this.suppressTimeout) {
      // A trigger can answer a split challenge. Release the complete line
      // without feeding earlier lines of hidden script echo to the trigger.
      if (this.outputSuppressed) tapData = challenge.raw
      this.stopOutputSuppression(false)
    }

    if (this.suppressTimeout) {
      const buf = this._osc633Carry + str
      const frame = this._findOsc633Frame(buf)
      this._osc633Carry = this._osc633PartialTail(frame ? buf.slice(frame.lastEnd) : buf)
      const wasHidden = this.outputSuppressed
      // Read the snapshot before stopOutputSuppression clears it.
      const promptLine = this._suppressionLine
      if (frame?.hasCwd || (frame && !this.onSuppressionEndCallback)) {
        this.stopOutputSuppression(true, frame.hasCwd)
      }
      if (frame && wasHidden) {
        // Show the prompt immediately. Fish writes A before its cwd report,
        // which can arrive in a later chunk within the same deadline.
        this._awaitingOutput = false
        this.outputSuppressed = false
        this.suppressedData = []
        this.suppressedChars = 0
        // Reuse the prompt line only when unchanged, preserving the duplicate-prompt fix.
        const current = this._readInputLine()
        const replaceLine = !!promptLine && !!current &&
          current.row === promptLine.row && current.text === promptLine.text
        const visible = (replaceLine ? '\r\x1b[J' : '\r\n') + buf.slice(frame.start)
        // Still run the upstream step that updates Expect state from the visible prompt.
        this._readAuthPrompt(visible)
        this._enqueueWrite(visible)
        return
      }
      if (wasHidden) {
        if (this.suppressedChars < MAX_SUPPRESSED_CHARS) {
          this.suppressedChars += str.length
          this.suppressedData.push(str)
        }
        return
      }
    }

    // Coalesce the actual write (see _enqueueWrite). notifyOnData /
    // onTerminalWrite fire once per flush instead of once per chunk.
    // Automation taps run here on the decoded string, before coalescing
    // (and after the suppression early-return above, so suppressed
    // keepalive/shell-integration echo never triggers automations).
    if (this._dataTaps.size) {
      // Both trigger and wait scans retain 64 KiB. Feed a combined SSH
      // snapshot in half-window chunks so matches can span boundaries.
      let start = 0
      do {
        let end = interrupted ? Math.min(start + WRITE_WINDOW, tapData.length) : tapData.length
        const next = tapData.charCodeAt(end)
        if ((next >= 0xdc00 && next <= 0xdfff) || (next === 10 && tapData[end - 1] === '\r')) end--
        const chunk = tapData.slice(start, end)
        for (const fn of this._dataTaps) {
          try {
            fn(chunk)
          } catch (e) {
            console.error('[dataTap]', e)
          }
        }
        start = end
      } while (start < tapData.length)
    }
    this._enqueueWrite(str)
  }

  // Buffer decoded output and flush it on a short timer so a burst of messages
  // becomes a single (size-capped) term.write() call, keeping the main thread
  // free to handle UI events and input between flushes.
  _enqueueWrite = (str) => {
    if (!this.term || !str) {
      return
    }
    this._writeBuffer.push(str)
    this._bufferChars += str.length
    this.term.parent?.startupQueue?.onExpectOutput?.(this, str.length)
    // Classify late packets on arrival. A stalled parser can take longer
    // than the interrupt window to release the previous write.
    const late = this._socket.pendingInputBoundaries || Date.now() < this._interruptUntil
    if (late && this._bufferChars >= WRITE_WINDOW && this._canInterruptOutput()) {
      this._dropOldestUntil(INTERRUPT_TAIL)
    }
    if (this._bufferChars > this._maxBufferChars) {
      // Leave room for the next burst instead of copying 2 MiB per packet.
      this._dropOldestUntil(Math.floor(this._maxBufferChars / 2))
    }
    if (this._inFlight >= WRITE_WINDOW) return
    // A hidden window gets its timers throttled by Chromium (Electron's
    // backgroundThrottling defaults to true), which would stall the flush
    // timer and force the cap to drop real output. Nothing is painted
    // while hidden, so submit available work without a timer.
    if (document.hidden) {
      clearTimeout(this._flushTimer)
      this._flushWrites()
      return
    }
    // Interactive fast path: if the last flush was longer ago than the
    // coalescing window (keystroke echo, command result after idle), flush
    // immediately so typing adds zero latency. Only output arriving inside
    // a burst window pays the coalescing delay — which is exactly the flood
    // case coalescing exists for.
    const elapsed = Date.now() - this._lastFlushTime
    if (elapsed >= this._flushIntervalMs) {
      clearTimeout(this._flushTimer)
      this._flushWrites()
      return
    }
    if (!this._flushScheduled) {
      this._flushScheduled = true
      this._flushTimer = setTimeout(this._flushWrites, this._flushIntervalMs - elapsed)
    }
  }

  // Under heavy flood the producer outruns the renderer; once pending output
  // exceeds the cap we drop the OLDEST chunks (preserving the newest, visible
  // tail and the line currently being rewritten). The first kept chunk is
  // trimmed to the next newline so we never render a half line / broken escape.
  //
  // Dropping is lossy but must never corrupt the stream. The discarded tail
  // usually ended mid-repaint, so a surviving frame can still open with a
  // rewind (ESC[nA) or a cursor restore (ESC[8) aimed at output we never
  // wrote — left in, those yank the cursor back over already-rendered history
  // and overwrite it, which is far worse than the dropped data. Stripping them
  // (see stripLeadingCursorOps) degrades output to appending from wherever the
  // cursor actually is.
  _dropOldestUntil = (limit = this._maxBufferChars) => {
    if (this._bufferChars <= limit) return
    const buffered = this._writeBuffer.join('')
    const { output, dropped } = trimBacklog(buffered, limit, this._modePrefix, this._maxBufferChars)
    this._writeBuffer = [output]
    this._bufferChars = output.length
    if (!dropped) return
    this._droppedChars += dropped
    if (!this._droppedWarned) {
      this._droppedWarned = true
      console.warn('[AttachAddon] Heavy output detected; coalescing writes and dropping intermediate output to keep the UI responsive.')
    }
  }

  // The worker's drain request follows its last data frame. Put the
  // acknowledgement behind both coalesced text and any pending xterm writes,
  // even if the last frame was suppressed or contained a partial character.
  _drainOutput = (done) => {
    clearTimeout(this._flushTimer)
    this._flushWrites(true)
    // xterm's synchronous resize flush stops at a falsy chunk and discards
    // the rest of the queue. An empty byte array survives that flush.
    this.term.write(new Uint8Array(0), done)
  }

  // Consume only the prefix we can submit. Joining the entire backlog for
  // each slice would copy megabytes on every parser callback.
  _takeWrite = (budget) => {
    const buf = this._writeBuffer
    if (this._bufferChars <= budget) {
      this._writeBuffer = []
      return buf.length === 1 ? buf[0] : buf.join('')
    }
    let count = 0
    let size = 0
    while (size < budget) size += buf[count++].length
    const parts = buf.splice(0, count)
    const last = parts.pop()
    let end = last.length - (size - budget)
    const next = last.charCodeAt(end)
    if (next >= 0xdc00 && next <= 0xdfff) end--
    if (end < last.length) buf.unshift(last.slice(end))
    return parts.join('') + last.slice(0, end)
  }

  _flushWrites = (force = false) => {
    this._flushScheduled = false
    this._flushTimer = null
    if (!this._bufferChars || !this.term) return
    // SSH drain barriers and final session output must stay ordered even
    // when the socket closes before another parser callback can run.
    const budget = force ? this._bufferChars : WRITE_WINDOW - this._inFlight
    if (budget <= 0) return
    const data = this._takeWrite(budget)
    if (!data) return
    this._bufferChars -= data.length
    const { term } = this
    this._lastFlushTime = Date.now()
    // The callback fires once xterm has parsed the chunk into the buffer; that
    // is the moment the prompt (and any echo) is actually on screen, which is
    // what _recordLineBaseline samples.
    this._writeWithBaseline(data)
    // Notify parent that the terminal buffer has been updated (echo received),
    // once per flush instead of once per chunk.
    term.parent?.onOutputActivity?.(this._lastFlushTime, this._lastInputTime, data.length)
    term.parent?.notifyOnData()
    term.parent?.onTerminalWrite?.()
  }

  // Best-effort bookkeeping of what sits on the current command line. Only
  // answers "could there be input we saw no printable character for?"; whether
  // a newline is safe to send is decided by _lineHasUnsubmittedInput.
  _trackPendingInput = (data) => {
    if (typeof data !== 'string') {
      // Mouse reports in the default (X10) encoding arrive through
      // terminal.onBinary as a Uint8Array. They never type a character, and
      // this runs before _sendData, so throwing here would swallow the click.
      return
    }
    if (data.startsWith(ESC)) {
      // Cursor keys, history recall, bracketed paste: the resulting line
      // content is unknown (Up can put a whole command on the line).
      this._pendingInputUnknown = true
      return
    }
    for (const ch of data) {
      if (ch === '\r' || ch === '\n' || ch === '\x03' || ch === '\x15') {
        this._pendingInputLength = 0
        this._pendingInputUnknown = false
      } else if (ch === '\x7f' || ch === '\b') {
        this._pendingInputLength = Math.max(0, this._pendingInputLength - 1)
      } else if (ch >= ' ') {
        this._pendingInputLength += 1
      }
    }
  }

  sendToServer = (data) => {
    // A rejected Ctrl+C or Enter must not clear the guard on hidden input.
    if (this._socket.moving) {
      // xterm can still answer a terminal query while draining the last
      // write. Its response belongs to the same shell, whoever resumes it.
      if (this._pendingWrite && isTerminalReport(data)) {
        this.moveReports ??= []
        this.moveReports.push(data)
      }
      return false
    }
    // Keep upstream recognition of xterm reports so ConPTY is not blocked by the input gate.
    if (isTerminalReport(data)) {
      this._sendData(data, false, true)
      return
    }
    // 普通输入保留发送来源和广播状态，认证响应仅在确实显示认证提示时直通。
    if (this._captureStartupInput(data, { fromTerminal: true })) return
    this._lastInputTime = Date.now()
    this._trackPendingInput(data)
    // Start echo detection when password prompt is suspected
    if (this._passwordPromptDetected && !this._pendingEchoCheck && !submitsInput(data)) {
      this._pendingEchoCheck = { char: data, time: Date.now() }
      clearTimeout(this._echoCheckTimer)
      this._echoCheckTimer = setTimeout(this._onEchoCheckTimeout, 200)
    }
    this._sendData(data, false, true)
  }

  _startKeepalive = () => {
    this._stopKeepalive()
    this._keepaliveTimer = setInterval(this._checkKeepalive, this._keepaliveInterval)
  }

  _stopKeepalive = () => {
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer)
      this._keepaliveTimer = null
    }
  }

  // The input line as the terminal renders it: absolute buffer row plus text,
  // trailing blanks trimmed. null when there is nothing to read (no terminal,
  // or a full-screen app owns the alternate screen).
  _readInputLine = () => {
    const buf = this.term?.buffer?.active
    if (!buf || buf.type === 'alternate' || typeof buf.getLine !== 'function') {
      return null
    }
    const row = (buf.baseY || 0) + (buf.cursorY || 0)
    const line = buf.getLine(row)
    return line ? { row, text: line.translateToString(true) } : null
  }

  // Sample the input line once xterm has parsed a chunk. While nothing is
  // pending this is a prompt with an empty line - exactly the state a keepalive
  // newline is harmless in - so it becomes the reference to compare against.
  // Skipped while input is pending or of unknown length, so the echo of what
  // the user typed (or a recalled command) never becomes the new reference.
  _recordLineBaseline = () => {
    if (this.disposed || this._pendingInputLength > 0 || this._pendingInputUnknown) {
      return
    }
    const info = this._readInputLine()
    this._lineBaseline = info ? { row: info.row, length: info.text.length } : null
    const queue = this.term?.parent?.startupQueue
    if (queue?.pausedForPassword === this || queue?.expect?.addon === this) queue.onOutputParsed(this)
  }

  // Would writing \n to the PTY submit something the user did not submit?
  _lineHasUnsubmittedInput = () => {
    // Never type into a password prompt: an empty password attempt can burn an
    // auth attempt (and retry limits), a skipped keepalive only risks an idle
    // timeout.
    if (this._passwordPromptDetected) {
      return true
    }
    const buf = this.term?.buffer?.active
    if (buf && buf.type === 'alternate') {
      // vim/less/top own the screen; a newline there inserts a line or pages
      // forward instead of hitting an empty shell line.
      return true
    }
    return this._hasPendingLineInput(this._readInputLine())
  }

  // The alternate buffer itself inhibits keepalive only until it closes.
  // Carry actual pending input through the move, including hidden typing.
  _hasPendingLineInput = (info) => {
    if (this._pendingInputLength > 0) return true
    const base = this._lineBaseline
    if (!info || !base) {
      // No readable line yet: fall back to the keystroke tracking alone.
      return this._pendingInputUnknown
    }
    // A longer line than the bare prompt - or a line on a different row, which
    // is what a wrapped or recalled command looks like - means content.
    return info.row !== base.row || info.text.length > base.length
  }

  // A flushed screen still excludes an incomplete character or escape
  // sequence. Only move at a boundary where a new parser can take over.
  hasPartialOutput () {
    const parser = this.term?._core?._inputHandler?._parser
    return (this._trackedDecoder === this.decoder && !!this._decoderPending) ||
      parser?.currentState !== parser?.initialState
  }

  canSuspendForMove () {
    // PowerShell still needs this exact port to release held type-ahead.
    return !this.holdInterruptInput && !this.hasPartialOutput()
  }

  // A redraw at another window size invalidates the old prompt baseline.
  // Never copy hidden keystrokes or pending authentication replies.
  getMoveInputState () {
    const tracker = this.term?.parent?.cmdAddon
    const input = this._readInputLine()
    const line = input?.text.trimEnd()
    const pending = this._pendingInputUnknown || this._hasPendingLineInput(input) ||
      this._passwordPromptDetected || this._isAuthPrompt()
    const awaiting = this._awaitingOutput || this._lastInputTime > this._lastDataTime
    return {
      pending,
      awaiting,
      received: this.hasReceivedInitialData,
      prompt: !pending && !awaiting && !tracker?.currentCommand && tracker?.isAtTrackedPrompt(line) ? line : null,
      password: this._passwordPromptDetected,
      // A challenge can start before suspension and finish after attachment.
      outputLine: this._lastOutputLine,
      truncated: this._outputLineTruncated,
      authAbove: this._authPromptAbove,
      // Shell integration can still be requested after startup. Preserve
      // its foreground program and network device checks across the move.
      pendingUserInput: this.term?.parent?.startupQueue?.pendingUserInput,
      startupOutput: this._startupOutput,
      reports: this.moveReports
    }
  }

  flushMoveReports (reports = this.moveReports) {
    this.moveReports = null
    // Bypass input broadcast and command history for these terminal replies.
    if (reports) for (const data of reports) this.term.parent.sendControl(data)
  }

  restoreMoveInputState ({
    pending, awaiting, received, prompt, password, outputLine, truncated,
    authAbove, pendingUserInput, startupOutput, reports
  }) {
    this._pendingInputUnknown = pending
    this._awaitingOutput = awaiting
    this.hasReceivedInitialData = received
    this._passwordPromptDetected = password
    this._lastOutputLine = outputLine
    this._outputLineTruncated = truncated
    this._authPromptAbove = authAbove
    this._startupOutput = startupOutput
    const queue = this.term?.parent?.startupQueue
    if (queue) queue.pendingUserInput = pendingUserInput
    // The serialized screen omits OSC 633. Only recreate a marker for the
    // same idle, tracked prompt. Never infer readiness from a prompt shape.
    if (prompt && this._readInputLine()?.text.trimEnd() === prompt) {
      this.term.parent.cmdAddon.trackPrompt(true)
    }
    this._recordLineBaseline()
    // The destination has its own tab activity map and password picker.
    if (password) this.term?.parent?.onPasswordPromptDetected?.()
    this.flushMoveReports(reports)
  }

  _checkKeepalive = () => {
    if (this._socket.moving || this.suppressTimeout || this.outputSuppressed || this.term?.parent?.startupQueue?.expect?.addon === this) {
      return
    }
    // A keepalive writes a newline, including between login challenges.
    const queue = this.term?.parent?.startupQueue
    if (queue?.inputGate?.isActive(this) || queue?.pausedForPassword === this || this._isAuthPrompt()) {
      return
    }
    // The keepalive makes the server write a newline to the PTY, which would
    // submit a command the user has typed but not yet run.
    if (this.term?.parent?.invalidateImagePaste || this._lineHasUnsubmittedInput()) {
      return
    }
    const now = Date.now()
    const idleSinceData = now - this._lastDataTime
    const idleSinceInput = now - this._lastInputTime
    if (idleSinceData >= this._keepaliveInterval && idleSinceInput >= this._keepaliveInterval) {
      // Tell the server to write \n to the PTY so bash's read() wakes up and
      // resets the TMOUT alarm. The user has explicitly enabled keepalive and
      // accepts the side-effect of an occasional echoed newline / re-prompt.
      // Start output suppression to hide the echoed prompt.
      const sock = this._socket
      if (sock && sock.readyState === 1 /* OPEN */) {
        this.startOutputSuppression(500, null, true)
        sock.send(JSON.stringify({ action: 'keepalive' }))
      }
    }
  }

  setKeepalive = (enabled) => {
    if (enabled) {
      this._startKeepalive()
    } else {
      this._stopKeepalive()
    }
  }

  addSocketListener = (socket, type, handler) => {
    socket.addEventListener(type, handler)
    return {
      dispose: () => {
        if (!handler) {
          return
        }
        socket.removeEventListener(type, handler)
      }
    }
  }

  dispose = () => {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this._cancelInterruptInput?.()
    this._startupAuthInputActive = false
    this._startupOutput = ''
    if (this._socket.onTerminalDrain === this._drainOutput) this._socket.onTerminalDrain = null
    if (this._socket.canInterruptOutput === this._canInterruptOutput) this._socket.canInterruptOutput = null
    this.term?.parent?.startupQueue?.cancelExpect?.(this)
    this._stopKeepalive()
    clearTimeout(this._echoCheckTimer)
    this._echoCheckTimer = null
    // End any pending suppression *before* dropping `term`, so the callback
    // (and the promise the startup queue is awaiting) is released instead of
    // hanging forever on a connection that is already gone.
    this.stopOutputSuppression(true)
    this.onInitialDataCallback = null
    if (this._flushTimer) {
      clearTimeout(this._flushTimer)
      this._flushTimer = null
    }
    this._flushScheduled = false
    this._writeBuffer = []
    this._bufferChars = 0
    this._dataTaps.clear()
    // Reset the streaming decoder so any partial multi-byte sequence held
    // over from this connection can not leak into a reused instance.
    this.decoder = new TextDecoder('utf-8')
    this.term = null
    this._disposables.forEach(d => d.dispose())
    this._disposables.length = 0
  }
}
