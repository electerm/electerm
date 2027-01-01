import type { SerializeAddon } from '@xterm/addon-serialize'
import type { IBufferCell, Terminal } from '@xterm/xterm'
import type { BufferSnapshot, TerminalScreen } from '../../types/tab-move'

// SerializeAddon restores the visible buffers, but replaying scroll margins
// or origin mode homes the cursor. It also omits DECSC (the cursor a shell
// or full-screen application can restore later). Keep the xterm internals
// needed for those fields here, away from persisted reload state.
type LinkSnapshot = BufferSnapshot['links'][number]
type Charsets = BufferSnapshot['savedCharsets']

interface ExtendedAttrs {
  _ext: number
  ext: number
  urlId: number
  clone(): ExtendedAttrs
}

interface Attributes extends Pick<IBufferCell, 'isBold' | 'isDim'> {
  fg: number
  bg: number
  extended: ExtendedAttrs
  isProtected(): number
  updateExtended(): void
}

type Cell = IBufferCell & Attributes

interface BufferLine {
  length: number
  isWrapped: boolean
  _extendedAttrs: Partial<Record<number, ExtendedAttrs>>
  getFg(x: number): number
  getBg(x: number): number
  getWidth(x: number): number
  hasContent(x: number): number
  loadCell(x: number, cell: Cell): Cell
  setCell(x: number, cell: Cell): void
  setCellFromCodepoint(x: number, code: number, width: number, attrs: Attributes): void
  clone(): BufferLine
}

interface LiveBuffer extends Pick<BufferSnapshot,
  'x' | 'y' | 'tabs' | 'scrollTop' | 'scrollBottom' | 'savedX' | 'savedY' |
  'savedCharsets' | 'savedGlevel' | 'savedOriginMode' | 'savedWraparoundMode'> {
  ybase: number
  savedCurAttrData: Attributes
  lines: {
    length: number
    get(y: number): BufferLine
    set(y: number, line: BufferLine): void
  }
}

interface MoveTerminal extends Terminal {
  // The public API returns a mutable CellData, typed as a read-only view.
  readonly buffer: { active: { getNullCell(): Cell } } & Terminal['buffer']
  _core: {
    buffers: { normal: LiveBuffer, alt: LiveBuffer, active: LiveBuffer }
    _oscLinkService: {
      _dataByLinkId: { size: number }
      getLinkData(id: number): LinkSnapshot['data'] | undefined
      registerLink(data: LinkSnapshot['data']): number
      addLineToLink(id: number, y: number): void
    }
    _inputHandler: { _curAttrData: Attributes, _parser: { precedingJoinState: number } }
    _charsetService: {
      charsets: Charsets
      glevel: number
      setgCharset(index: number, value: Charsets[number]): void
      setgLevel(level: number): void
    }
    mouseStateService: { activeEncoding: string }
    coreService: {
      decPrivateModes: Pick<Terminal['options'], 'cursorStyle' | 'cursorBlink'> & { colorSchemeUpdates: boolean }
    }
  }
}

// SerializeAddon retains the underline of an OSC 8 link, but not its
// destination. Keep runs of linked cells, never interpolate a URI into VT.
function linkState (term: MoveTerminal, buffer: LiveBuffer) {
  const service = term._core._oscLinkService
  if (!service?._dataByLinkId?.size) return []
  const links = new Map<number, LinkSnapshot>()
  const cell = term.buffer.active.getNullCell()
  const link = (id: number) => {
    if (!links.has(id)) {
      const data = service.getLinkData(id)
      if (data) links.set(id, { data, runs: [] })
    }
    return links.get(id)
  }
  for (let y = 0; y < buffer.lines.length; y++) {
    const line = buffer.lines.get(y)
    // loadCell checks the live flags, ignoring stale links after an erase.
    for (const key in line._extendedAttrs) {
      const x = Number(key)
      const id = line.loadCell(x, cell).extended.urlId
      const runs = id && link(id)?.runs
      if (!runs) continue
      const row = y - buffer.ybase
      const last = runs.at(-1)
      if (last && last[0] === row && last[2] === x) last[2]++
      else runs.push([row, x, x + 1])
    }
  }
  if (term._core.buffers.active === buffer) {
    const { fg, bg, extended } = term._core._inputHandler._curAttrData
    const active = link(extended.urlId)
    // The serializer makes a link's implicit underline explicit. Preserve
    // the underlying style so closing the link also ends its underline.
    if (active) active.style = { fg, bg, ext: extended._ext }
  }
  return [...links.values()]
}

// SerializeAddon omits DECSCA and trailing blank rows with a background.
// SGR 22 can also drop bold or dim when it clears both. Read the attribute
// words directly to avoid allocating cells across scrollback.
function lineState (term: MoveTerminal, buffer: LiveBuffer) {
  const wrappedRows: number[] = []
  const runs: BufferSnapshot['attributeRuns'] = []
  const cell = term.buffer.active.getNullCell()
  for (let y = 0; y < buffer.lines.length; y++) {
    const line = buffer.lines.get(y)
    if (line.isWrapped) wrappedRows.push(y - buffer.ybase)
    let run: typeof runs[number] | undefined
    for (let x = 0; x < line.length; x++) {
      cell.fg = line.getFg(x)
      cell.bg = line.getBg(x)
      const fg = cell.isBold()
      const bg = cell.isDim() || cell.isProtected() || (!cell.isBgDefault() && !line.hasContent(x)) ? cell.bg : 0
      if (!fg && !bg) continue
      if (run && run[2] === x && run[3] === fg && run[4] === bg) {
        run[2]++
      } else {
        run = [y - buffer.ybase, x, x + 1, fg, bg]
        runs.push(run)
      }
    }
  }
  return { wrappedRows, attributeRuns: runs }
}

function restoreRuns (
  buffer: LiveBuffer, cell: Cell, runs: BufferSnapshot['attributeRuns'] | LinkSnapshot['runs'],
  apply: (cell: Cell, fg: number, bg: number) => void, onLine?: (y: number) => void
) {
  for (const [row, start, end, fg = 0, bg = 0] of runs) {
    const y = row + buffer.ybase
    if (y < 0) continue
    const line = buffer.lines.get(y)
    onLine?.(y)
    for (let x = start; x < end; x++) {
      apply(line.loadCell(x, cell), fg, bg)
      line.setCell(x, cell)
    }
  }
}

function restoreLinks (term: MoveTerminal, links?: LinkSnapshot[]) {
  if (!links?.length) return
  const { _oscLinkService: service, buffers, _inputHandler: handler } = term._core
  const buffer = buffers.active
  const cell = term.buffer.active.getNullCell()
  for (const { data, runs, style } of links) {
    const id = service.registerLink(data)
    const apply = (attrs: Attributes) => {
      attrs.extended = attrs.extended.clone()
      attrs.extended.urlId = id
      attrs.updateExtended()
    }
    if (style) {
      const current = handler._curAttrData
      apply(current)
      current.fg = style.fg
      current.bg = style.bg
      current.extended.ext = style.ext
    }
    restoreRuns(buffer, cell, runs, apply, y => service.addLineToLink(id, y))
  }
}

function bufferState (term: MoveTerminal, buffer?: LiveBuffer): BufferSnapshot | undefined {
  if (!buffer?.savedCurAttrData) return
  return {
    links: linkState(term, buffer),
    ...lineState(term, buffer),
    x: buffer.x,
    y: buffer.y,
    tabs: buffer.tabs,
    scrollTop: buffer.scrollTop,
    scrollBottom: buffer.scrollBottom,
    savedX: buffer.savedX,
    savedY: buffer.savedY - buffer.ybase,
    fg: buffer.savedCurAttrData.fg,
    bg: buffer.savedCurAttrData.bg,
    savedCharsets: buffer.savedCharsets,
    savedGlevel: buffer.savedGlevel,
    savedOriginMode: buffer.savedOriginMode,
    savedWraparoundMode: buffer.savedWraparoundMode
  }
}

function restoreBuffer (term: MoveTerminal, buffer?: LiveBuffer, state?: BufferSnapshot) {
  if (!buffer || !state) return
  for (const row of state.wrappedRows) {
    const y = row + buffer.ybase
    if (y >= 0) buffer.lines.get(y).isWrapped = true
  }
  if (state.attributeRuns?.length) {
    restoreRuns(buffer, term.buffer.active.getNullCell(), state.attributeRuns, (cell, fg, bg) => {
      cell.fg |= fg
      if (bg) cell.bg = bg
    })
  }
  buffer.x = state.x
  buffer.y = state.y
  buffer.tabs = state.tabs
  buffer.scrollTop = state.scrollTop
  buffer.scrollBottom = state.scrollBottom
  buffer.savedX = state.savedX
  buffer.savedY = Math.max(0, buffer.ybase + state.savedY)
  buffer.savedCurAttrData.fg = state.fg
  buffer.savedCurAttrData.bg = state.bg
  buffer.savedCharsets = state.savedCharsets
  buffer.savedGlevel = state.savedGlevel
  buffer.savedOriginMode = state.savedOriginMode
  buffer.savedWraparoundMode = state.savedWraparoundMode
}

// Replay each physical row separately. SerializeAddon relies on printing
// the first character of a continuation to force wrapping, but that cell
// may have been erased. Restore the original wrap flags after replay.
function serializeScreen (term: MoveTerminal, addon: SerializeAddon) {
  const originals: [LiveBuffer['lines'], number, BufferLine][] = []
  const { normal, alt } = term._core.buffers
  try {
    for (const { lines } of [normal, alt]) {
      for (let y = 0; y < lines.length; y++) {
        const line = lines.get(y)
        let copy = line.isWrapped ? line.clone() : null
        // With wrapping off, xterm can write into the second half of a
        // wide character. Printing that hidden cell adds an extra line.
        for (let x = 0; x < line.length - 1; x++) {
          if (line.getWidth(x) !== 2 || !line.getWidth(x + 1)) continue
          copy ??= line.clone()
          copy.setCellFromCodepoint(x + 1, 0, 0, line.loadCell(x, term.buffer.active.getNullCell()))
        }
        if (copy) {
          copy.isWrapped = false
          originals.push([lines, y, line])
          lines.set(y, copy)
        }
      }
    }
    return addon.serialize()
  } finally {
    for (const [lines, y, line] of originals) lines.set(y, line)
  }
}

export function serializeForMove (terminal: Terminal, addon: SerializeAddon): TerminalScreen {
  const term = terminal as MoveTerminal
  let screen = serializeScreen(term, addon)
  // SerializeAddon ends the normal buffer with the current rendition, but
  // emits the first alternate cells relative to default attributes.
  if (term.buffer.active.type === 'alternate') {
    screen = screen.replace('\x1b[?1049h', '\x1b[0m\x1b[?1049h')
  }
  // Tracking and encoding are independent. The application still expects
  // the mouse and keyboard reports it selected in the source window.
  const encoding = term._core?.mouseStateService?.activeEncoding
  if (encoding === 'SGR') screen += '\x1b[?1006h'
  if (encoding === 'SGR_PIXELS') screen += '\x1b[?1016h'
  if (term.modes.win32InputMode) screen += '\x1b[?9001h'
  if (term.options.convertEol) screen += '\x1b[20h'
  const current = term._core?._inputHandler?._curAttrData
  if (current?.isBold()) screen += '\x1b[1m'
  if (current?.isDim()) screen += '\x1b[2m'
  if (current?.isProtected()) screen += '\x1b[1"q'
  const modes = term._core?.coreService?.decPrivateModes
  if (modes?.colorSchemeUpdates) screen += '\x1b[?2031h'
  // DECSCUSR uses odd numbers for blinking, even for steady cursors.
  const cursor = modes?.cursorStyle && { block: 2, underline: 4, bar: 6 }[modes.cursorStyle]
  if (cursor) screen += '\x1b[' + (cursor - Number(modes.cursorBlink)) + ' q'
  const buffers = term._core?.buffers
  const charset = term._core?._charsetService
  return {
    screen,
    cols: term.cols,
    rows: term.rows,
    scrolledBack: term.buffer.active.baseY - term.buffer.active.viewportY,
    precedingJoinState: term._core?._inputHandler?._parser?.precedingJoinState,
    charsets: charset?.charsets,
    glevel: charset?.glevel,
    normal: bufferState(term, buffers?.normal),
    alternate: term.buffer.active.type === 'alternate' ? bufferState(term, buffers?.alt) : undefined
  }
}

export async function restoreMovedScreen (terminal: Terminal, snapshot: TerminalScreen) {
  const term = terminal as MoveTerminal
  term.resize(snapshot.cols, snapshot.rows)
  // xterm registers each link's line markers in the active buffer.
  const write = (data: string) => new Promise<void>(resolve => term.write(data, resolve))
  let { screen } = snapshot
  if (snapshot.alternate && snapshot.normal?.links?.length) {
    const start = screen.indexOf('\x1b[?1049h')
    await write(screen.slice(0, start))
    restoreLinks(term, snapshot.normal.links)
    screen = screen.slice(start)
  }
  if (screen) await write(screen)
  restoreLinks(term, (snapshot.alternate || snapshot.normal)?.links)
  const buffers = term._core?.buffers
  restoreBuffer(term, buffers?.normal, snapshot.normal)
  restoreBuffer(term, buffers?.alt, snapshot.alternate)
  if (snapshot.scrolledBack) {
    // Use xterm's scroll API so new output won't snap back to the live tail.
    term.scrollToLine(Math.max(0, term.buffer.active.baseY - snapshot.scrolledBack))
  }
  // Restore DEC line drawing only after replaying the Unicode cells.
  const charset = term._core?._charsetService
  if (charset && snapshot.charsets) {
    snapshot.charsets.forEach((value, index) => charset.setgCharset(index, value))
    charset.setgLevel(snapshot.glevel!)
  }
  // Stream continuity for REP and combining characters depends on the
  // last input character, not the final byte emitted by SerializeAddon.
  const parser = term._core?._inputHandler?._parser
  if (parser && snapshot.precedingJoinState !== undefined) parser.precedingJoinState = snapshot.precedingJoinState
  term.refresh?.(0, term.rows - 1)
}
