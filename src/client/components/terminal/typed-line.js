/**
 * The line the user is composing, rebuilt from the input stream.
 *
 * Why not read the rendered row: network gear does not follow the prompt
 * shapes `getCurrentInput` knows (`$ `, `# `, `> ` ... with a trailing
 * space). On a Comware switch the row reads `<NMYC-WH-FH-MSR3600>exit`, so
 * the prompt never matches and the "command" comes out as the whole row -
 * a deliberate `exit` looked like a typo. Keystrokes carry no prompt at
 * all, so this is device independent by construction.
 *
 * This is evidence about what the user asked for, never about why the
 * connection ended: the SSH server's exit status stays the authority for
 * that (it can return 0 after its own idle timeout, see session-end.js).
 *
 * `trusted: false` means text reached the line without passing through
 * here - cursor keys, history recall, bracketed paste, an IME commit. The
 * accumulated line then proves nothing and must not be used.
 */

// Commands that end a session on purpose: unix shells, network gear CLIs.
// A miss only keeps a tab open, which is the safe direction.
const exitCommandReg = /^(?:exit|logout|quit)(?:\s|$)/

export const emptyTypedLine = () => ({ text: '', trusted: true })

// Read the whole logical line up to the cursor, excluding shell autosuggestions.
export function inputToCursor (term) {
  const buf = term?.buffer.active
  if (buf?.type !== 'normal') return null
  const cursor = buf.baseY + buf.cursorY
  let row = cursor
  while (row > 0 && buf.getLine(row)?.isWrapped) row--
  let text = ''
  for (let i = row; i <= cursor; i++) {
    text += buf.getLine(i).translateToString(true, 0, i === cursor ? buf.cursorX : undefined)
  }
  // A delayed cursor movement can move part of the same input to the right
  // of the cursor without removing a single character from the line.
  let fullText = text + buf.getLine(cursor).translateToString(true, buf.cursorX)
  for (let i = cursor + 1; buf.getLine(i)?.isWrapped; i++) {
    fullText += buf.getLine(i).translateToString(true)
  }
  return { row, offset: row - cursor, text, fullText }
}

/**
 * @param {{text: string, trusted: boolean, erased?: number}} line
 * @param {string} d - one chunk of terminal input
 * @returns {{text: string, trusted: boolean, erased?: number}}
 */
export function applyTypedInput (line, d) {
  // tab completes text the user did not type
  if (!d || d === '\t') {
    return line
  }
  if (d.includes('\x1b')) {
    // Bracketed text can echo like keystrokes but cannot prove an exit.
    if (d.startsWith('\x1b[200~') && d.endsWith('\x1b[201~')) {
      const text = d.slice(6, -6)
      if (!/\p{Cc}/u.test(text)) return { ...line, text: line.text + text, trusted: false }
    }
    // escape sequence: the line was changed behind our back
    return { ...line, trusted: false }
  }
  if (d === '\x7f' || d === '\b' || d === '\x17') {
    // Ctrl+W erases a word. Backspace removes a complete Unicode code point.
    const text = d === '\x17'
      ? line.text.trimEnd().slice(0, line.text.trimEnd().lastIndexOf(' ') + 1)
      : line.text.replace(/.$/u, '')
    const erased = (line.erased || 0) + line.text.length - text.length
    return { ...line, text, erased, trusted: d !== '\x17' && line.trusted }
  }
  if (d === '\x03' || d === '\x15') {
    // Ctrl+C / Ctrl+U: the line is gone, and any doubt about it with it
    return d === '\x15' ? { ...emptyTypedLine(), erased: line.text.length } : emptyTypedLine()
  }
  if (d.length === 1 && d >= ' ' && d < '\x7f') {
    return { ...line, text: line.text + d }
  }
  // Retain printable IME commits for delayed echo matching. They still
  // cannot establish that the user typed an exit command.
  if (!/\p{Cc}/u.test(d)) {
    return { ...line, text: line.text + d, trusted: false }
  }
  // a control key that is not ours
  return { ...line, trusted: false }
}

/**
 * Did the user submit a line that ends the session?
 * @param {{text: string, trusted: boolean}} line
 * @returns {boolean}
 */
export function isExitCommandLine (line) {
  return line.trusted === true && exitCommandReg.test(line.text.trim())
}
