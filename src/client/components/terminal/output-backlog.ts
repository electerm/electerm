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

const CSI = `(?:${ESC}\\[|\x9b)`
export const SCREEN_SWITCH = new RegExp(`${CSI}\\?(?:[0-9]+;)*0*(?:47|1047|1049)(?:;[0-9]+)*[hl]`)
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

// A control sequence may span writes, including the start of a dropped batch.
export function trailingModePrefix (text: string) {
  return text.slice(-64).match(MODE_PREFIX)?.[0] || ''
}

// Preserve the last change per mode, in order (mouse protocols and alternate
// screens share state). A program's cleanup often precedes a large final log.
function restoreModes (skipped: string) {
  const modes = new Map<string, string>()
  const remember = (key: string, sequence: string) => {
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

export function trimBacklog (text: string, limit: number, prefix: string, maxChars: number) {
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

function ansiSequenceEnd (str: string, start: number) {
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

export function stripLeadingCursorOps (str: string) {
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

function startAfterPartialAnsi (str: string, start: number) {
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

function truncationMarker (dropped: number) {
  const kb = Math.round(dropped / 1024)
  // Cancel unfinished controls, close any OSC 8 link and reset log colors
  // before writing the marker and prompt. SGR 0 alone leaves links active.
  return `\x18\x1b]8;;\x1b\\\x1b[0m\r\n...[electerm] output truncated, ${kb}K skipped...\r\n`
}

export function truncateTerminalOutput (str: string, maxChars: number) {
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
