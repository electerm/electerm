/**
 * Notification text a program sends with an escape sequence (#5149):
 *   OSC 9    ESC ] 9 ; message ST
 *   OSC 777  ESC ] 777 ; notify ; title ; body ST
 *
 * The program may run on a remote server, so its text is untrusted: it is
 * reduced to one short line of plain text before it leaves this module.
 */

import type { IParser } from '@xterm/xterm'

export const maxOscMessageLength = 200
const maxFieldUnits = maxOscMessageLength * 10

const controlChars = /[\p{Cc}\p{Zl}\p{Zp}]/gu
// Format characters can hide or reorder text, and lone surrogates are not valid
// text. Keep ZWNJ and ZWJ: Persian and emoji need them.
const hiddenChars = /(?![\u200c\u200d])[\p{Cf}\p{Cs}]/gu
// Braille pattern blank is a spacing symbol, outside Unicode's whitespace classes.
const visibleText = /[^\s\u2800\p{Default_Ignorable_Code_Point}]/u
let graphemes: Intl.Segmenter | undefined

function wholeGraphemePrefix (text: string, limit: number) {
  if (text.length <= limit) return text
  if (typeof Intl.Segmenter !== 'function') return text.slice(0, limit)
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const segment = graphemes.segment(text).containing(limit)
  return text.slice(0, segment?.index ?? limit)
}

function cleanPart (text: string, start = 0, end = text.length) {
  // Two extra UTF-16 units let the segmenter see the code point after the cap.
  // Whitespace folding can bring that boundary into the displayed message.
  const sample = text.slice(start, Math.min(end, start + maxFieldUnits + 2))
  const line = wholeGraphemePrefix(sample, maxFieldUnits)
    .replace(controlChars, ' ')
    .replace(hiddenChars, '')
    .replace(/\s+/g, ' ')
    .trim()
  // Joiners and variation selectors alone must not consume the bell interval.
  return visibleText.test(line) ? line : ''
}

function limitMessage (line: string) {
  if (line.length <= maxOscMessageLength) return line
  const chars = Array.from(line)
  if (chars.length <= maxOscMessageLength) return line
  // Reserve one code point for the ellipsis and convert the cutoff to UTF-16.
  const limit = chars.slice(0, maxOscMessageLength - 1).join('').length
  const prefix = wholeGraphemePrefix(line, limit)
  return visibleText.test(prefix) ? prefix + '…' : ''
}

export function cleanOscMessage (text: string) {
  return limitMessage(cleanPart(text))
}

// ConEmu gave OSC 9 numbered subcommands: 9;4 progress, 9;9 current directory,
// 9;12 prompt start... None of them is a message.
export function parseOsc9 (data: string) {
  return /^\d+(;|$)/.test(data) ? '' : cleanOscMessage(data)
}

export function parseOsc777 (data: string) {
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
export function listenOscNotifications (
  term: { parser: Pick<IParser, 'registerOscHandler'> },
  onMessage: (message: string) => void
) {
  for (const [code, parse] of [[9, parseOsc9], [777, parseOsc777]] as const) {
    term.parser.registerOscHandler(code, data => {
      const message = parse(data)
      if (message) onMessage(message)
      return !!message
    })
  }
}
