// xterm checks its time budget only between writes. Split after formatting
// so a busy pane cannot monopolize the renderer for an entire merged batch.
const writeSize = 8 * 1024

// Match the introducer and body, leaving the terminator for the next step.
// OSC ends on BEL too. ESC interrupts the current sequence and starts another.
/* eslint-disable no-control-regex */
const controls = /(\x1b\]|\x9d)[^\x07\x18\x1a\x1b\x9c]*|(\x1b[PX^_]|[\x90\x98\x9e\x9f])[^\x18\x1a\x1b\x9c]*|(\x1b\[|\x9b)[ -?]*|(\x1b)[ -/]*/g

// Everything that changes the text color: SGR, save / restore cursor and reset.
const colorControls = /\x1b(?:\[([\d;:]*)m|([78c]))/g
const unfinishedControl = /\x1b(?:\[[\d;:]*)?$/
/* eslint-enable no-control-regex */

const defaultColor = '39'

// Text color after an SGR sequence with these parameters.
function nextColor (params, color) {
  const list = params.split(';')
  for (let i = 0; i < list.length; i++) {
    const param = list[i]
    const code = Number(param.split(':')[0])
    if (code === 0) {
      color = defaultColor
    } else if (code === 38 || code === 48 || code === 58) {
      // 38;5;n and 38;2;r;g;b span several parameters, 38:5:n is a single one
      const size = param.includes(':') ? 1 : { 5: 3, 2: 5 }[list[i + 1]] || 1
      if (code === 38) color = list.slice(i, i + size).join(';')
      i += size - 1
    } else if ((code >= 30 && code <= 39) || (code >= 90 && code <= 97)) {
      color = param
    }
  }
  return color
}

export class KeywordHighlighterAddon {
  constructor (keywords, isHighlightDisabled = () => false, flowControlled = false) {
    this.keywords = keywords || []
    this.flowControlled = flowControlled
    this.isHighlightDisabled = isHighlightDisabled
    this.compiledPatterns = this.compilePatterns()
    // Text color the program itself has set, put back after each keyword
    this.color = defaultColor
    this.savedColor = defaultColor
    this.unfinished = ''
    // Lines longer than this are written without highlighting. Write coalescing
    // in the attach addon merges ordinary command output (e.g. `show running-config`)
    // into chunks well over this size, so large writes are highlighted line by
    // line instead of being skipped whole; only single huge lines are skipped.
    this.maxHighlightLength = 4096
    // Writes larger than this bypass keyword highlighting entirely: a command
    // flood or download progress, where scanning every byte (and rebuilding the
    // result string) is pure overhead.
    this.maxHighlightChunkLength = 256 * 1024
    // Compile the ANSI/OSC splitter once instead of allocating a new RegExp on
    // every write (this was the #1 allocation in the hot path under load).
    const ESC = String.fromCharCode(27) // \x1b
    const BEL = String.fromCharCode(7) // \x07
    // eslint-disable-next-line no-control-regex
    this._ansiPattern = new RegExp('(' + ESC + '\\][^' + BEL + ESC + ']*(?:' + BEL + '|' + ESC + '\\\\)|' + ESC + '\\[\\??[0-9;]*[A-Za-z])', 'g')
  }

  // Pre-compile all regex patterns once for better performance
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

  getColorCode = (color) => {
    const colorMap = {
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

  containsDcsSequence = (text) => {
    const ESC = String.fromCharCode(27)
    return text.includes(ESC + 'P')
  }

  escape = str => {
    return str.replace(/\\x1B/g, '\\x1B')
      .replace(/\033/g, '\\033')
  }

  // Follow the program's own text color. Sequences can be split over writes.
  trackColor = (data) => {
    const text = this.unfinished + data
    if (!text.includes('\x1b')) return
    for (const [, params, control] of text.matchAll(colorControls)) {
      if (control === '7') this.savedColor = this.color
      else if (control === '8') this.color = this.savedColor
      else if (control === 'c') this.color = this.savedColor = defaultColor
      else this.color = nextColor(params, this.color)
    }
    this.unfinished = unfinishedControl.exec(text)?.[0] || ''
  }

  highlightKeywords = (text) => {
    // Early exit if no patterns
    if (this.compiledPatterns.length === 0) {
      return text
    }

    // Split text into segments: ANSI/OSC sequences vs plain text
    // Match OSC sequences (ESC ] ... BEL or ESC ] ... ESC \) and CSI sequences (ESC [ ... letter)
    const ansiPattern = this._ansiPattern
    ansiPattern.lastIndex = 0

    const segments = []
    let lastIndex = 0
    let match

    while ((match = ansiPattern.exec(text)) !== null) {
      // Add plain text before this sequence
      if (match.index > lastIndex) {
        segments.push({ type: 'text', content: text.slice(lastIndex, match.index) })
      }
      // Add the ANSI sequence (don't highlight)
      segments.push({ type: 'ansi', content: match[0] })
      lastIndex = ansiPattern.lastIndex
    }

    // Add remaining plain text
    if (lastIndex < text.length) {
      segments.push({ type: 'text', content: text.slice(lastIndex) })
    }

    // Highlight only plain text segments using two-phase approach
    // to prevent patterns from interfering with each other's ANSI codes
    const result = segments.map(seg => {
      this.trackColor(seg.content)
      if (seg.type === 'ansi') {
        return seg.content
      }
      const content = seg.content
      // Phase 1: collect all match positions from all patterns on original text
      const matches = []
      for (const { regex, colorCode } of this.compiledPatterns) {
        regex.lastIndex = 0
        let m
        while ((m = regex.exec(content)) !== null) {
          if (m[0].length === 0) {
            regex.lastIndex++
            continue
          }
          matches.push({
            start: m.index,
            end: m.index + m[0].length,
            text: m[0],
            colorCode
          })
        }
      }
      if (matches.length === 0) {
        return content
      }
      // Phase 2: sort by position, remove overlaps (first pattern wins)
      matches.sort((a, b) => a.start - b.start || a.end - b.end)
      const filtered = [matches[0]]
      for (let i = 1; i < matches.length; i++) {
        if (matches[i].start >= filtered[filtered.length - 1].end) {
          filtered.push(matches[i])
        }
      }
      // Build result with ANSI codes inserted at correct positions
      let highlighted = ''
      let pos = 0
      for (const m of filtered) {
        highlighted += content.slice(pos, m.start)
        highlighted += m.colorCode + m.text + `\u001b[${this.color}m`
        pos = m.end
      }
      highlighted += content.slice(pos)
      return highlighted
    }).join('')

    return result
  }

  // Highlight a write of any size: small writes in one pass, larger ones line
  // by line so a long line can't make the whole chunk skip highlighting.
  highlightChunk = (text, enabled = true) => {
    if (!this.compiledPatterns.length) return text
    if (!enabled || text.length > this.maxHighlightChunkLength) {
      if (this.flowControlled) return this.highlightStream(text, false)
      this.trackColor(text)
      return text
    }
    if (text.length <= this.maxHighlightLength) return this.highlightLine(text)
    return text.split('\n').map(this.highlightLine).join('\n')
  }

  highlightLine = (line) => {
    // Apply the limit to the entire line before splitting out ANSI codes.
    const format = line.length <= this.maxHighlightLength
    if (this.flowControlled) return this.highlightStream(line, format)
    if (format) return this.highlightKeywords(line)
    this.trackColor(line)
    return line
  }

  // A drain can fall anywhere in an OSC title, an image or a CSI command.
  // Forward every fragment immediately, retaining just its introducer so
  // that a highlight escape can never interrupt the payload on the next write.
  highlightStream (data, format) {
    if (!format) this.trackColor(data)
    const prefix = this.controlPrefix || ''
    const text = prefix + data
    this.controlPrefix = ''
    let pos = prefix.length
    let result = ''
    controls.lastIndex = 0
    let match
    while ((match = controls.exec(text))) {
      if (match.index > pos && format) result += this.highlightKeywords(text.slice(pos, match.index))
      let end = controls.lastIndex
      if (end === text.length) {
        this.controlPrefix = match[1] || match[2] || match[3] || match[4]
      } else if (text[end] !== '\x1b') {
        controls.lastIndex = ++end
      }
      if (format) {
        const control = text.slice(Math.max(pos, match.index), end)
        this.trackColor(control)
        result += control
      }
      pos = end
    }
    return format ? result + this.highlightKeywords(text.slice(pos)) : data
  }

  activate (terminal) {
    this.terminal = terminal
    // Store the original write method properly bound to terminal
    this.originalWrite = terminal.write.bind(terminal)
    // Only hold output across a resize when the sender bounds pending bytes.
    const write = this.flowControlled ? this.createPacedWriter(terminal) : this.originalWrite
    terminal.write = (data, callback) => {
      if (typeof data === 'string') {
        const dcs = this.containsDcsSequence(data)
        const highlight = !dcs && !terminal.displayRaw && !this.isHighlightDisabled()
        data = this.highlightChunk(data, highlight)
        if (!dcs && terminal.displayRaw) data = this.escape(data)
      }
      return write(data, callback)
    }
  }

  createPacedWriter (terminal) {
    this.originalResize = terminal.resize
    // xterm's synchronous resize flush can replay completed slices or
    // interrupt an async image handler. Wait for the current writes, holding
    // later output behind the resize so a continuous stream cannot starve it.
    let pending = 0
    let resize
    const finishResize = () => {
      if (!this.terminal) return
      const { cols, rows, writes } = resize
      try {
        this.originalResize.call(terminal, cols, rows)
      } finally {
        resize = null
        for (const [data, callback] of writes) write(data, callback)
      }
    }
    terminal.resize = (cols, rows) => {
      if (!pending && !resize) return this.originalResize.call(terminal, cols, rows)
      resize = { cols, rows, writes: resize?.writes || [] }
    }
    const writeSlices = (data, done) => {
      if (typeof data !== 'string') return this.originalWrite(data, done)
      let start = 0
      while (data.length - start > writeSize) {
        let end = start + writeSize
        const next = data.charCodeAt(end)
        if (next >= 0xdc00 && next <= 0xdfff) end--
        this.originalWrite(data.slice(start, end))
        start = end
      }
      return this.originalWrite(data.slice(start), done)
    }
    const write = (data, callback) => {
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
    // Restore the original write method when disposing the addon
    this.terminal.write = this.originalWrite
    if (this.flowControlled) this.terminal.resize = this.originalResize
    this.originalResize = null
    this.originalWrite = null
    this.terminal = null
  }
}
