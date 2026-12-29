/**
 * Notification text a program sends with an escape sequence (#5149):
 *   OSC 9    ESC ] 9 ; message ST
 *   OSC 777  ESC ] 777 ; notify ; title ; body ST
 *
 * The program may run on a remote server, so its text is untrusted: it is
 * reduced to one short line of plain text before it leaves this module.
 */

export const maxOscMessageLength = 200

const controlChars = /[\p{Cc}\p{Zl}\p{Zp}]/gu
// Format characters can hide or reorder text, and lone surrogates are not valid
// text. Keep ZWNJ and ZWJ: Persian and emoji need them.
const hiddenChars = /(?![\u200c\u200d])[\p{Cf}\p{Cs}]/gu
const visibleText = /[^\s\p{Default_Ignorable_Code_Point}]/u
let graphemes

function cleanPart (text, start = 0, end = text.length) {
  // Limit each field before cleaning it, even if the sequence spans megabytes.
  const line = text.slice(start, Math.min(end, start + maxOscMessageLength * 10))
    .replace(controlChars, ' ')
    .replace(hiddenChars, '')
    .replace(/\s+/g, ' ')
    .trim()
  // Joiners and variation selectors alone must not consume the bell interval.
  return visibleText.test(line) ? line : ''
}

function limitMessage (line) {
  if (line.length <= maxOscMessageLength) return line
  const chars = Array.from(line)
  if (chars.length <= maxOscMessageLength) return line
  let prefix = chars.slice(0, maxOscMessageLength - 1).join('')
  // Keep the code point budget, but back up if it cuts a flag, accent or ZWJ sequence.
  if (typeof Intl.Segmenter === 'function') {
    graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    const { index } = graphemes.segment(line).containing(prefix.length)
    prefix = line.slice(0, index)
  }
  return visibleText.test(prefix) ? prefix + '…' : ''
}

export function cleanOscMessage (text) {
  return limitMessage(cleanPart(text))
}

// ConEmu gave OSC 9 numbered subcommands: 9;4 progress, 9;9 current directory,
// 9;12 prompt start... None of them is a message.
export function parseOsc9 (data) {
  return /^\d+(;|$)/.test(data) ? '' : cleanOscMessage(data)
}

export function parseOsc777 (data) {
  const prefix = 'notify;'
  if (!data.startsWith(prefix)) return ''
  // Only the first separator after "notify;" is structural. Leave the rest in the body.
  const separator = data.indexOf(';', prefix.length)
  const title = cleanPart(data, prefix.length, separator < 0 ? data.length : separator)
  const body = separator < 0 ? '' : cleanPart(data, separator + 1)
  return limitMessage([title, body].filter(Boolean).join(': '))
}

/**
 * Call onMessage with the text of every notification sequence. xterm accepts
 * both endings, BEL and ESC \, and does not report that BEL as a bell.
 */
export function listenOscNotifications (term, onMessage) {
  for (const [code, parse] of [[9, parseOsc9], [777, parseOsc777]]) {
    term.parser.registerOscHandler(code, data => {
      const message = parse(data)
      if (message) onMessage(message)
      return !!message
    })
  }
}
