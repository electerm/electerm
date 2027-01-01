import type { ITerminalAddon, IUnicodeVersionProvider, Terminal } from '@xterm/xterm'
import type { Keyword } from '../../common/keyword-presets.ts'
import type { TerminalSnapshot } from '../../types/tab-move'

type HighlightState = NonNullable<TerminalSnapshot['highlights']>
type Rules = readonly Partial<Keyword>[]
type UnicodeService = Pick<IUnicodeVersionProvider, 'wcwidth'>
type Write = Terminal['write']

interface HighlightTerminal extends Pick<Terminal, 'write' | 'resize'> {
  displayRaw?: boolean
  _core?: { unicodeService?: UnicodeService }
}

interface PendingResize {
  cols: number
  rows: number
  writes: Parameters<Write>[]
}

// xterm checks its time budget only between writes. Split after formatting
// so a busy pane cannot monopolize the renderer for an entire merged batch.
const writeSize = 8 * 1024

// Match the introducer and body, leaving the terminator for the next step.
// OSC ends on BEL too. ESC interrupts the current sequence and starts another.
/* eslint-disable no-control-regex */
// C0 and DEL do not end CSI. xterm also strips BOM before parsing.
const executes = /[\x00-\x17\x19\x1c-\x1f]/
const embedded = /[\x00-\x17\x19\x1c-\x1f\x7f\ufeff]/g
const hasEmbedded = new RegExp(embedded.source)
const esc = '\x1b' + embedded.source + '*'
const controls = new RegExp([
  '(' + esc + '\\]|\x9d)[^\x07\x18\x1a\x1b\x80-\x9f]*', // OSC
  '(' + esc + '[PX^_]|[\x90\x98\x9e\x9f])[^\x18\x1a\x1b\x80-\x9f]*', // DCS, SOS, PM, APC
  '(' + esc + '\\[|\x9b)[\x00-\x17\x19\x1c-?\x7f\ufeff]*', // CSI
  '(\x1b)[\x00-\x17\x19\x1c-/\x7f\ufeff]*' // other ESC
].join('|'), 'g')
const hasControl = /[\x1b\x90\x98\x9b\x9d-\x9f]/
// Complete cursor movements, erases, cursor visibility changes and BEL-ended
// titles don't affect the saved colors. Other controls need the stream parser.
const ordinaryControl = /\x1b(?:\[(?:[\d;:]*[A-HJKfm]|\?25[hl])|\][^\x07\x18\x1a\x1b\x80-\x9f]*\x07)/
const statefulControls = new RegExp('(?!' + ordinaryControl.source + ')(?:' + controls.source + ')', 'g')
// Skip style-only SGRs and standalone background/underline colors. Only
// a reset, 30–39 or 90–97 can change the foreground.
const possibleForeground = /\x1b\[(?![45]8;(?:5;\d+|2;\d+;\d+;\d+)m)(?:[\d:]*;)*0*(?:3\d|9[0-7])?(?=[:;m])/
const sgr = new RegExp('(?=' + possibleForeground.source + ')\\x1b\\[([\\d;:]*)m', 'y')
/* eslint-enable no-control-regex */

const defaultColor = '39'
// Leave most of the attach addon's 16 ms flush interval for xterm and paint.
// Check between regex calls, and also bound allocations and injected escapes.
const highlightBudgetMs = 4
// Charge each candidate for its opening and restoring SGR. This bounds
// both match storage and the amount of extra work handed to xterm.
const maxAddedChars = 20 * 1024

// Common RGB pairs exceed 32 characters but need no parameter normalization.
// Capture just the foreground to avoid allocating and rejoining all 10 fields.
const rgb = /(?:;2(?:;\d{1,3}){3}|:2:?(?::\d{1,3}){3})/
const rgbPair = new RegExp('^(38' + rgb.source + ')(?:;48' + rgb.source + ')?$')

// xterm keeps 32 parameters, 32 subparameters and clamps numbers to int32.
// Normalize only long sequences. In a split control, retain a trailing separator
// for overflow so the next fragment cannot extend the last accepted number.
function controlBody (match: RegExpExecArray, partial = false) {
  const raw = match[0].slice((match[3] || match[4]).length)
  const body = hasEmbedded.test(raw) ? raw.replace(embedded, '') : raw
  return normalizeParams(body, partial)
}

function normalizeParams (body: string, partial = false) {
  if (body.length < 32 || (body.length <= 96 && !/^(?:[^:]*:){33}/.test(body) && !/\d{10}/.test(body))) return body
  if (!/^\??[\d;:]*!?$/.test(body)) return ' '
  const suffix = body.endsWith('!') ? '!' : ''
  const params = (suffix ? body.slice(0, -1) : body).split(';', 33)
  const overflow = params.length > 32
  if (overflow) params.pop()
  let remaining = 32
  for (let i = 0; i < params.length; i++) {
    const parts = params[i].split(':', remaining + 2)
    const extra = parts.length > remaining + 1
    if (extra) parts.pop()
    remaining -= parts.length - 1
    params[i] = parts.join(':').replace(/\d{3,}/g, digits => String(Math.min(Number(digits), 0x7fffffff)))
    if (extra && partial && i === params.length - 1) params[i] += ':'
  }
  return params.join(';') + (partial && overflow ? ';' : '') + suffix
}

function nextColor (params: string) {
  if (!params || params === '0') return defaultColor
  if (/^(3[0-79]|9[0-7])$/.test(params)) return params
  let color: string | undefined
  const list = params.split(';', 32)
  for (let i = 0; i < list.length; i++) {
    const param = list[i]
    const code = param.includes(':') ? Number(param.split(':')[0]) : Number(param)
    if (code === 0) {
      color = defaultColor
    } else if (code === 38 || code === 48 || code === 58) {
      // Consume the whole color, including padded modes like 48;05;32.
      const mode = param.includes(':') ? Number(param.split(':')[1]) : parseInt(list[i + 1], 10)
      const start = i
      // xterm stops consuming top-level parameters at the first subparameter.
      // Unknown modes consume the remaining slots in xterm's color parser.
      const advance = mode === 5 ? 2 : mode === 2 ? 4 : mode ? 5 : 6
      const last = Math.min(list.length - 1, i + advance)
      while (i < last && !list[i].includes(':')) i++
      if (code === 38 && (mode === 2 || mode === 5)) color = list.slice(start, i + 1).join(';')
    } else if ((code >= 30 && code <= 39) || (code >= 90 && code <= 97)) {
      color = String(code)
    }
  }
  return color
}

// The active xterm Unicode provider decides which marks occupy their own cell.
// The fallback also supports standalone formatting without a terminal.
function joinsCell (code: number | undefined, unicode?: UnicodeService | null) {
  if (code === undefined || code < 0xa0) return false
  if (code === 0xfeff || code === 0xad) return true
  if (unicode?.wcwidth) return unicode.wcwidth(code) === 0
  return /[\p{Mn}\p{Me}\p{Cf}]/u.test(String.fromCodePoint(code))
}

// A restoring SGR clears xterm's preceding character, making an immediately
// following REP a no-op. Seed it again in the program's color, then let xterm
// handle the remaining count. Never expand the count into a string.
function repeatAfterRestore (content: string, params: string, color: string, unicode?: UnicodeService | null) {
  if (!/^[\d;:]*$/.test(params)) return ''
  let last = ''
  for (const char of content) {
    const code = char.codePointAt(0)!
    if (code === 0xad || code === 0xfeff || code === 0x7f) continue
    if (code < 32 || (code >= 0x80 && code < 0xa0)) last = ''
    else if (joinsCell(code, unicode)) last += char
    else last = char
  }
  if (!last) return ''
  const count = Math.min(parseInt(params, 10) || 1, 0x7fffffff)
  // Even a single repeat must clear xterm's preceding character again.
  return last + (count > 1 ? '\x1b[' + (count - 1) + 'b' : '\x1b[' + color + 'm')
}

export class KeywordHighlighterAddon implements ITerminalAddon {
  declare flowControlled: boolean
  declare isHighlightDisabled: () => boolean | undefined
  declare keywords: Rules
  declare compiledPatterns: { regex: RegExp, colorCode: string }[]
  declare color: string
  declare buffer: number
  declare savedColors: string[]
  declare controlPrefix: string
  declare trailingMatch: string
  declare maxHighlightLength: number
  declare maxHighlightChunkLength: number
  declare exhausted: boolean
  declare remaining: number
  declare deadline: number
  declare terminal?: HighlightTerminal | null
  declare unicode?: UnicodeService | null
  declare originalWrite?: Write | null
  declare originalResize?: Terminal['resize'] | null

  constructor (
    keywords?: Rules,
    isHighlightDisabled: () => boolean | undefined = () => false,
    flowControlled = false,
    stream?: HighlightState
  ) {
    this.flowControlled = flowControlled
    this.isHighlightDisabled = isHighlightDisabled
    this.setKeywords(keywords)
    // Text color the program itself has set, put back after each keyword
    this.color = stream?.color ?? defaultColor
    this.buffer = stream?.buffer ?? 0
    this.savedColors = stream?.savedColors ?? [defaultColor, defaultColor]
    this.controlPrefix = stream?.controlPrefix ?? ''
    this.trailingMatch = stream?.trailingMatch ?? ''
    // Lines longer than this are written without highlighting. Write coalescing
    // in the attach addon merges ordinary command output (e.g. `show running-config`)
    // into chunks well over this size, so large writes are highlighted line by
    // line instead of being skipped whole; only single huge lines are skipped.
    this.maxHighlightLength = 4096
    // Writes larger than this bypass keyword highlighting entirely: a command
    // flood or download progress, where scanning every byte (and rebuilding the
    // result string) is pure overhead.
    this.maxHighlightChunkLength = 256 * 1024
  }

  // The screen contains our injected SGRs. Only the stream parser knows
  // the program's own colors and which character a following REP needs.
  getMoveState (): HighlightState {
    const { color, buffer, savedColors, controlPrefix, trailingMatch } = this
    return { color, buffer, savedColors: [...savedColors], controlPrefix, trailingMatch }
  }

  // Config snapshots are deep copies. Compare only fields that affect matching,
  // and keep the current parser, writer and resize queue when the rules change.
  setKeywords (keywords?: Rules) {
    const rules: Rules = Array.isArray(keywords) ? keywords : []
    if (this.keywords?.length === rules.length && rules.every((rule, i) =>
      rule?.keyword === this.keywords[i]?.keyword && rule?.color === this.keywords[i]?.color
    )) return
    this.keywords = rules
    this.compiledPatterns = this.compilePatterns()
  }

  compilePatterns = () => {
    const patterns = []
    for (const obj of this.keywords) {
      const { keyword, color = 'red' } = obj || {}
      if (keyword) {
        try {
          patterns.push({
            regex: new RegExp(keyword, 'gi'),
            colorCode: this.getColorCode(color)
          })
        } catch (e) {
          console.error('Invalid keyword regex:', keyword, e)
        }
      }
    }
    return patterns
  }

  getColorCode = (color: string) => {
    const colorMap: Record<string, string> = {
      green: '\u001b[32m',
      yellow: '\u001b[33m',
      blue: '\u001b[34m',
      magenta: '\u001b[35m',
      cyan: '\u001b[36m',
      white: '\u001b[37m',
      red: '\u001b[31m'
    }
    return colorMap[color] || colorMap.red
  }

  containsDcsSequence = (text: string) => {
    const ESC = String.fromCharCode(27)
    return text.includes(ESC + 'P')
  }

  escape = (str: string) => {
    return str.replace(/\\x1B/g, '\\x1B')
      .replaceAll('\x1b', '\\033')
  }

  // xterm saves the foreground with the cursor, separately in each buffer.
  trackControl (match: RegExpExecArray, final: string) {
    if (match[1] || match[2]) return
    // Erase and movement controls are common in full-screen refreshes.
    if (match[3] && !'msuphl'.includes(final)) return
    if (final === 'm' && match[3] && match[0].length >= 12) {
      const pair = rgbPair.exec(match[0].slice(match[3].length))
      if (pair) {
        this.color = pair[1]
        return
      }
    }
    const params = controlBody(match)
    if (match[4] && !params) {
      if (final === '7') this.savedColors[this.buffer] = this.color
      if (final === '8') this.color = this.savedColors[this.buffer]
      if (final === 'c') {
        this.buffer = 0
        this.savedColors.fill(defaultColor)
        this.color = defaultColor
      }
      return
    }
    if (!match[3]) return
    if (final === 'm' && /^[\d;:]*$/.test(params)) {
      this.color = nextColor(params) ?? this.color
    } else if (final === 's' && /^[\d;:]*$/.test(params)) {
      this.savedColors[this.buffer] = this.color
    } else if (final === 'u' && /^[\d;:]*$/.test(params)) {
      this.color = this.savedColors[this.buffer]
    } else if (final === 'p' && /^[\d;:]*!$/.test(params)) {
      this.color = this.savedColors[this.buffer] = defaultColor
    } else if ((final === 'h' || final === 'l') && /^\?[\d;:]*$/.test(params)) {
      const entering = final === 'h'
      for (const value of params.slice(1).split(';', 32)) {
        const mode = parseInt(value, 10)
        if (entering && (mode === 1048 || mode === 1049)) this.savedColors[this.buffer] = this.color
        if (mode === 47 || mode === 1047 || mode === 1049) this.buffer = entering ? 1 : 0
        if (!entering && (mode === 1048 || mode === 1049)) this.color = this.savedColors[this.buffer]
      }
    }
  }

  highlightText (content: string, format: boolean) {
    if (!content || (this.trailingMatch && /^[\ufeff\u00ad\x7f]+$/.test(content))) return content
    this.trailingMatch = ''
    if (!format || this.exhausted) return content
    const matches = []
    for (const { regex, colorCode } of this.compiledPatterns) {
      regex.lastIndex = 0
      while (true) {
        if (performance.now() >= this.deadline) {
          this.exhausted = true
          return content
        }
        const m = regex.exec(content)
        if (!m) break
        if (!m[0].length) {
          regex.lastIndex++
          continue
        }
        // Patterns use JS code units. Never splice a color between the
        // halves of a surrogate pair, even at a write boundary.
        const first = m[0].charCodeAt(0)
        const last = m[0].charCodeAt(m[0].length - 1)
        if ((first >= 0xdc00 && first <= 0xdfff) || (last >= 0xd800 && last <= 0xdbff)) continue
        // Don't put a style change between a base character and its marks.
        if (joinsCell(m[0].codePointAt(0), this.unicode) || joinsCell(content.codePointAt(regex.lastIndex), this.unicode)) continue
        this.remaining -= colorCode.length + this.color.length + 3
        if (this.remaining < 0) {
          this.exhausted = true
          return content
        }
        matches.push({ start: m.index, end: regex.lastIndex, colorCode })
      }
    }
    if (!matches.length) return content
    matches.sort((a, b) => a.start - b.start || a.end - b.end)
    const restore = '\x1b[' + this.color + 'm'
    let highlighted = ''
    let pos = 0
    for (const m of matches) {
      if (m.start < pos) continue
      highlighted += content.slice(pos, m.start) + m.colorCode + content.slice(m.start, m.end) + restore
      pos = m.end
    }
    if (pos === content.length) this.trailingMatch = content
    return highlighted + content.slice(pos)
  }

  highlightKeywords = (text: string) => this.highlightChunk(text)

  trackUnformatted (text: string) {
    if (this.trailingMatch) this.highlightText(text, false)
    if (!possibleForeground.test(text)) return
    // Look back only as far as the most recent foreground change. Most
    // colored logs have thousands of SGRs but end with a single reset.
    let pos = text.length
    while (pos > 0) {
      pos = text.lastIndexOf('\x1b', pos - 1)
      if (pos < 0) break
      sgr.lastIndex = pos
      const match = sgr.exec(text)
      if (!match) continue
      const color = nextColor(normalizeParams(match[1]))
      if (color !== undefined) {
        this.color = color
        break
      }
    }
  }

  highlightChunk = (text: string, enabled = true) => {
    if (!this.compiledPatterns.length || !enabled || text.length > this.maxHighlightChunkLength) {
      return this.highlightStream(text, false)
    }
    this.exhausted = false
    this.remaining = maxAddedChars
    this.deadline = performance.now() + highlightBudgetMs
    if (text.length <= this.maxHighlightLength) return this.highlightStream(text, true)

    // Keep the per-line limit for coalesced writes. Once the budget runs out,
    // pass the rest through in one scan, still following the program's colors.
    let result = ''
    let start = 0
    while (start < text.length) {
      // Empty and control-only lines never enter the keyword regex loop.
      if (this.exhausted || performance.now() >= this.deadline) {
        return result + this.highlightStream(text.slice(start), false)
      }
      const newline = text.indexOf('\n', start)
      const end = newline < 0 ? text.length : newline
      const line = text.slice(start, end)
      result += this.highlightStream(line, line.length <= this.maxHighlightLength)
      if (newline < 0) break
      this.trailingMatch = ''
      result += '\n'
      start = end + 1
    }
    return result
  }

  // Both kinds of terminal can split a control across writes. Forward each
  // fragment immediately, retaining only a string introducer or a short CSI.
  highlightStream (data: string, format: boolean) {
    const prefix = this.controlPrefix
    if (!data) return data
    if (!prefix && !hasControl.test(data)) return this.highlightText(data, format)
    const text = prefix + data
    this.controlPrefix = ''
    // Scan only exceptional controls when not formatting. A split control
    // at either end shouldn't force us to parse every SGR in a large write.
    const scanner = format ? controls : statefulControls
    let pos = 0
    let result = ''
    scanner.lastIndex = 0
    let match
    while ((match = scanner.exec(text))) {
      if (match.index > pos) {
        if (format) result += this.highlightText(text.slice(pos, match.index), true)
        else this.trackUnformatted(text.slice(pos, match.index))
      }
      let repeat = ''
      let end = scanner.lastIndex
      if (this.trailingMatch && executes.test(match[0])) this.trailingMatch = ''
      if (end === text.length) {
        // Never accumulate an image, title or unbounded parameter list.
        if (match[1]) this.controlPrefix = '\x9d'
        else if (match[2]) this.controlPrefix = '\x90'
        else this.controlPrefix = (match[3] ? '\x9b' : '\x1b') + controlBody(match, true)
      } else if (!hasControl.test(text[end])) {
        if (this.trailingMatch && match[3] && text[end] === 'b') {
          repeat = repeatAfterRestore(this.trailingMatch, controlBody(match), this.color, this.unicode)
        }
        this.trailingMatch = ''
        this.trackControl(match, text[end])
        scanner.lastIndex = ++end
      } else {
        this.trailingMatch = ''
      }
      if (format) result += text.slice(Math.max(prefix.length, match.index), end) + repeat
      else if (repeat) data = text.slice(prefix.length, end) + repeat + text.slice(end)
      pos = end
    }
    if (pos < text.length) {
      if (format) result += this.highlightText(text.slice(pos), true)
      else this.trackUnformatted(text.slice(pos))
    }
    return format ? result : data
  }

  activate (terminal: HighlightTerminal) {
    this.terminal = terminal
    this.unicode = terminal._core?.unicodeService
    // Store the original write method properly bound to terminal
    this.originalWrite = terminal.write.bind(terminal)
    // Only hold output across a resize when the sender bounds pending bytes.
    const write = this.flowControlled ? this.createPacedWriter(terminal) : this.originalWrite
    terminal.write = (data, callback) => {
      if (typeof data === 'string' && !this.compiledPatterns.length && !terminal.displayRaw) {
        // A preset can be enabled halfway through an OSC or after a color change.
        data = this.highlightStream(data, false)
      } else if (typeof data === 'string') {
        const dcs = this.containsDcsSequence(data)
        const highlight = !dcs && !terminal.displayRaw && !this.isHighlightDisabled()
        data = this.highlightChunk(data, highlight)
        if (!dcs && terminal.displayRaw) data = this.escape(data)
      } else if (data?.byteLength) {
        // Binary output replaces the preceding cell. Empty drain markers don't.
        this.trailingMatch = ''
      }
      return write(data, callback)
    }
  }

  createPacedWriter (terminal: HighlightTerminal): Write {
    this.originalResize = terminal.resize
    // xterm's synchronous resize flush can replay completed slices or
    // interrupt an async image handler. Wait for the current writes, holding
    // later output behind the resize so a continuous stream cannot starve it.
    let pending = 0
    let resize: PendingResize | null
    const finishResize = () => {
      if (!this.terminal || !resize) return
      const { cols, rows, writes } = resize
      try {
        this.originalResize!.call(terminal, cols, rows)
      } finally {
        resize = null
        for (const [data, callback] of writes) write(data, callback)
      }
    }
    terminal.resize = (cols, rows) => {
      if (!pending && !resize) return this.originalResize!.call(terminal, cols, rows)
      resize = { cols, rows, writes: resize?.writes || [] }
    }
    const writeSlices: Write = (data, done) => {
      // Resolve the bound writer per call so disposal can release it.
      const originalWrite = this.originalWrite!
      if (typeof data !== 'string') return originalWrite(data, done)
      let start = 0
      while (data.length - start > writeSize) {
        let end = start + writeSize
        const next = data.charCodeAt(end)
        if (next >= 0xdc00 && next <= 0xdfff) end--
        originalWrite(data.slice(start, end))
        start = end
      }
      return originalWrite(data.slice(start), done)
    }
    const write: Write = (data, callback) => {
      pending++
      let completed = false
      const finish = () => {
        completed = true
        // xterm removes the completed write after invoking its callback.
        if (--pending === 0 && resize) queueMicrotask(finishResize)
      }
      try {
        writeSlices(data, () => {
          try { callback?.() } finally { finish() }
        })
      } catch (error) {
        // A rejected write has no completion callback to unblock resize.
        if (!completed) finish()
        throw error
      }
    }
    return (data, callback) => {
      if (resize) resize.writes.push([data, callback])
      else write(data, callback)
    }
  }

  dispose () {
    // xterm only disposes activated addons. Only a paced writer owns resize.
    const terminal = this.terminal!
    terminal.write = this.originalWrite!
    if (this.flowControlled) terminal.resize = this.originalResize!
    this.originalResize = null
    this.originalWrite = null
    this.unicode = null
    this.terminal = null
  }
}
