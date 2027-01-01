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
 * that (it can return 0 after its own idle timeout, see session-end.ts).
 *
 * `trusted: false` means text reached the line without passing through
 * here - cursor keys, history recall, bracketed paste, an IME commit. The
 * accumulated line then proves nothing and must not be used.
 */
import type { Terminal } from '@xterm/xterm'

export interface TypedLine {
  text: string
  trusted: boolean
  tail?: string
  erased?: number
  eraseFrom?: number
  completionAt?: number
  history?: boolean
  shellEdit?: boolean
  promptLength?: number
}

// Commands that end a session on purpose: unix shells, network gear CLIs.
// A miss only keeps a tab open, which is the safe direction.
const exitCommandReg = /^(?:exit|logout|quit)(?:\s|$)/
const homeKeys = new Set(['\x01', '\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~'])
const endKeys = new Set(['\x05', '\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~'])
const historyKeys = new Set(['\x10', '\x0e', '\x12', '\x13', '\x1b[A', '\x1b[B', '\x1bOA', '\x1bOB'])

export const emptyTypedLine = (): TypedLine => ({ text: '', trusted: true })

// The longest prefix of the command echoed at the end of the visible line.
// A prefix table keeps partial echoes linear even on long repetitive pastes.
export function echoedLength (shown: string, input: string) {
  if (shown.endsWith(input)) return input.length
  const n = Math.min(shown.length, input.length)
  if (!n) return 0
  // NUL cannot appear in either the rendered text or the printable input.
  const text = input.slice(0, n) + '\0' + shown.slice(-n)
  const prefix = new Uint32Array(text.length)
  for (let i = 1; i < text.length; i++) {
    let j = prefix[i - 1]
    while (j && text[i] !== text[j]) j = prefix[j - 1]
    prefix[i] = text[i] === text[j] ? j + 1 : j
  }
  return prefix[text.length - 1]
}

// Read the whole logical line up to the cursor, excluding shell autosuggestions.
export function inputToCursor (term?: Pick<Terminal, 'buffer'> | null) {
  const buf = term?.buffer.active
  if (buf?.type !== 'normal') return null
  const cursor = buf.baseY + buf.cursorY
  let row = cursor
  while (row > 0 && buf.getLine(row)?.isWrapped) row--
  let text = ''
  // The cursor and all preceding rows are inside the active buffer.
  for (let i = row; i <= cursor; i++) {
    text += buf.getLine(i)!.translateToString(true, 0, i === cursor ? buf.cursorX : undefined)
  }
  // A delayed cursor movement can move part of the same input to the right
  // of the cursor without removing a single character from the line.
  let fullText = text + buf.getLine(cursor)!.translateToString(true, buf.cursorX)
  for (let i = cursor + 1; buf.getLine(i)?.isWrapped; i++) {
    fullText += buf.getLine(i)!.translateToString(true)
  }
  return { row, offset: row - cursor, text, fullText }
}

/**
 * @param d - one chunk of terminal input
 * @param trackEcho - track edits needed by SSH image paste
 */
export function applyTypedInput (line: TypedLine, d: string, trackEcho = false): TypedLine {
  if (!d) return line
  // Tab asks the shell to supply the rest of the current word.
  if (d === '\t') return trackEcho ? { ...line, tail: '', completionAt: line.text.length } : line
  if (line.completionAt && /\p{Cc}/u.test(d)) line = { ...line, completionAt: 0 }
  // Keep text after the caret separate so edits made before a delayed SSH
  // echo are inserted at the caret. Movement still invalidates exit detection.
  const tail = line.tail || ''
  // History recall replaces the line. Neither side of the old caret can
  // explain later echoes or prove that input remains after Ctrl+U.
  if (trackEcho && historyKeys.has(d)) return { text: '', trusted: false, history: true }
  if (trackEcho && homeKeys.has(d)) {
    return { ...line, text: '', tail: line.text + tail, trusted: false }
  }
  if (trackEcho && endKeys.has(d)) {
    return { ...line, text: line.text + tail, tail: '', trusted: false }
  }
  // The shortcut handler sends Readline word movement using CSI or Meta.
  if (trackEcho && (d === '\x1b[1;5D' || d === '\x1bb')) {
    // Require a word boundary so a long preceding token is scanned once.
    const word = line.text.match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]+[^\p{L}\p{N}]*$/u)?.[0] || line.text
    return { ...line, text: line.text.slice(0, -word.length), tail: word + tail, trusted: false }
  }
  if (trackEcho && (d === '\x1b[1;5C' || d === '\x1bf')) {
    const word = tail.match(/^[^\p{L}\p{N}]*[\p{L}\p{N}]+/u)?.[0] || tail
    return { ...line, text: line.text + word, tail: tail.slice(word.length), trusted: false }
  }
  if (trackEcho && (d === '\x0b' || d === '\x1b[3~' || (d === '\x04' && tail))) {
    const rest = d === '\x0b' ? '' : tail.replace(/^./u, '')
    return { ...line, tail: rest, erased: (line.erased || 0) + tail.length - rest.length, trusted: !!tail && line.trusted }
  }
  if (trackEcho && (d === '\x1b[D' || d === '\x1bOD' || d === '\x02')) {
    const text = line.text.replace(/.$/u, '')
    return { ...line, text, tail: line.text.slice(text.length) + tail, trusted: false }
  }
  if (trackEcho && (d === '\x1b[C' || d === '\x1bOC' || d === '\x06')) {
    const first = tail.match(/^./u)?.[0] || ''
    return { ...line, text: line.text + first, tail: tail.slice(first.length), trusted: false }
  }
  if (d.includes('\x1b')) {
    // Bracketed text can echo like keystrokes but cannot prove an exit.
    if (trackEcho && d.startsWith('\x1b[200~') && d.endsWith('\x1b[201~')) {
      const text = d.slice(6, -6)
      if (!/\p{Cc}/u.test(text)) return { ...line, text: line.text + text, trusted: false }
    }
    // For untracked movement (e.g. Ctrl+Right), the position is unknown.
    // Don't carry a stale suffix into the next line clear.
    if (tail && d !== '\x1b[I' && d !== '\x1b[O') return { ...line, text: line.text + tail, tail: '', trusted: false }
    return { ...line, trusted: false }
  }
  if (d === '\x7f' || d === '\b' || (trackEcho && d === '\x17')) {
    if (!trackEcho) return { ...line, text: line.text.slice(0, -1) }
    // Ctrl+W erases a word. Backspace removes a complete Unicode code point.
    const text = d === '\x17'
      ? line.text.trimEnd().slice(0, line.text.trimEnd().lastIndexOf(' ') + 1)
      : line.text.replace(/.$/u, '')
    const erased = (line.erased || 0) + line.text.length - text.length
    return { ...line, text, erased, trusted: d !== '\x17' && line.trusted }
  }
  if (d === '\x03' || (!trackEcho && d === '\x15')) return emptyTypedLine()
  // Ctrl+U clears the input but earlier deletions may still be in flight.
  if (d === '\x15') return { ...line, text: '', trusted: true, erased: (line.erased || 0) + line.text.length }
  if (d.length === 1 && d >= ' ' && d < '\x7f') {
    return { ...line, text: line.text + d }
  }
  // Retain printable IME commits for delayed echo matching. They still
  // cannot establish that the user typed an exit command.
  if (trackEcho && !/\p{Cc}/u.test(d)) {
    return { ...line, text: line.text + d, trusted: false }
  }
  // Untracked control edits (e.g. Readline transpose) can move the caret.
  // The old suffix must not survive a subsequent line clear.
  if (trackEcho) return { ...line, text: line.text + tail, tail: '', trusted: false, shellEdit: true }
  return { ...line, trusted: false }
}

/**
 * Did the user submit a line that ends the session?
 */
export function isExitCommandLine (line: TypedLine) {
  return line.trusted === true && !line.tail && exitCommandReg.test(line.text.trim())
}
