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

export function cleanOscMessage (text) {
  // A sequence can carry megabytes: cut it before running the regexes.
  const line = text.slice(0, maxOscMessageLength * 10)
    .replace(controlChars, ' ')
    .replace(hiddenChars, '')
    .replace(/\s+/g, ' ')
    .trim()
  // Count code points so an emoji is never cut in half.
  const chars = Array.from(line)
  return chars.length > maxOscMessageLength
    ? chars.slice(0, maxOscMessageLength - 1).join('') + '…'
    : line
}

// ConEmu gave OSC 9 numbered subcommands: 9;4 progress, 9;9 current directory,
// 9;12 prompt start... None of them is a message.
export function parseOsc9 (data) {
  return /^\d+(;|$)/.test(data) ? '' : cleanOscMessage(data)
}

export function parseOsc777 (data) {
  const [command, title = '', ...body] = data.split(';')
  if (command !== 'notify') return ''
  const text = [title, body.join(';')].map(cleanOscMessage).filter(Boolean).join(': ')
  // The limit is for the whole message, not for each part.
  return cleanOscMessage(text)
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
