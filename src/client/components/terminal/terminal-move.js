// SerializeAddon restores the visible buffers, but replaying scroll margins
// or origin mode homes the cursor. It also omits DECSC (the cursor a shell
// or full-screen application can restore later). Keep the xterm internals
// needed for those fields here, away from persisted reload state.
function cursorState (buffer) {
  if (!buffer?.savedCurAttrData) return
  return {
    x: buffer.x,
    y: buffer.y,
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

function restoreCursor (buffer, state) {
  if (!buffer || !state) return
  buffer.x = state.x
  buffer.y = state.y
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
  // Tracking and encoding are independent. The application still expects
  // the mouse and keyboard reports it selected in the source window.
  const encoding = term._core?.mouseStateService?.activeEncoding
  if (encoding === 'SGR') screen += '\x1b[?1006h'
  if (encoding === 'SGR_PIXELS') screen += '\x1b[?1016h'
  if (term.modes.win32InputMode) screen += '\x1b[?9001h'
  const buffers = term._core?.buffers
  return {
    screen,
    cols: term.cols,
    rows: term.rows,
    normal: cursorState(buffers?.normal),
    alternate: term.buffer.active.type === 'alternate' ? cursorState(buffers?.alt) : undefined
  }
}

export async function restoreMovedScreen (term, snapshot) {
  term.resize(snapshot.cols, snapshot.rows)
  if (snapshot.screen) await new Promise(resolve => term.write(snapshot.screen, resolve))
  const buffers = term._core?.buffers
  restoreCursor(buffers?.normal, snapshot.normal)
  restoreCursor(buffers?.alt, snapshot.alternate)
  term.refresh?.(0, term.rows - 1)
}
