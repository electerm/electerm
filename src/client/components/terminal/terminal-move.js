// SerializeAddon restores the visible buffers, but replaying scroll margins
// or origin mode homes the cursor. It also omits DECSC (the cursor a shell
// or full-screen application can restore later). Keep the xterm internals
// needed for those fields here, away from persisted reload state.
function bufferState (buffer) {
  if (!buffer?.savedCurAttrData) return
  return {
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

function restoreBuffer (buffer, state) {
  if (!buffer || !state) return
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

export function serializeForMove (term, addon) {
  let screen = addon.serialize()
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
  const buffers = term._core?.buffers
  const charset = term._core?._charsetService
  return {
    screen,
    cols: term.cols,
    rows: term.rows,
    charsets: charset?.charsets,
    glevel: charset?.glevel,
    normal: bufferState(buffers?.normal),
    alternate: term.buffer.active.type === 'alternate' ? bufferState(buffers?.alt) : undefined
  }
}

export async function restoreMovedScreen (term, snapshot) {
  term.resize(snapshot.cols, snapshot.rows)
  if (snapshot.screen) await new Promise(resolve => term.write(snapshot.screen, resolve))
  const buffers = term._core?.buffers
  restoreBuffer(buffers?.normal, snapshot.normal)
  restoreBuffer(buffers?.alt, snapshot.alternate)
  // Restore DEC line drawing only after replaying the Unicode cells.
  const charset = term._core?._charsetService
  if (charset && snapshot.charsets) {
    snapshot.charsets.forEach((value, index) => charset.setgCharset(index, value))
    charset.setgLevel(snapshot.glevel)
  }
  term.refresh?.(0, term.rows - 1)
}
