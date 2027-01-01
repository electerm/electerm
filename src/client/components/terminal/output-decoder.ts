export type DecoderPending = number | boolean | { shifted: boolean, prefix: string }

export interface DecoderState {
  decoder: TextDecoder
  _trackedDecoder?: TextDecoder
  _decoderPending?: DecoderPending
}

const ESC = String.fromCharCode(27)

// A streaming TextDecoder does not expose its pending bytes. Track only
// how many continuation bytes the trailing UTF-8 character still needs.
function missingUtf8Bytes (bytes: Uint8Array, previous: DecoderPending = 0) {
  let i = bytes.length - 1
  while (i >= 0 && bytes.length - i <= 3 && (bytes[i] & 0xc0) === 0x80) i--
  if (i < 0) return Math.max(0, (typeof previous === 'number' ? previous : 0) - bytes.length)
  const lead = bytes[i]
  if (lead < 0xc2 || lead > 0xf4) return 0
  const size = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4
  return Math.max(0, size - (bytes.length - i))
}

const multibyteEncodings = new Set([
  'utf-16le', 'utf-16be', 'gbk', 'gb18030', 'big5', 'euc-jp', 'euc-kr', 'shift_jis'
])

// ISO-2022-JP stays shifted until ESC ( B. Keep the current shift while
// waiting for a designation, since an unrelated ANSI escape leaves it intact.
const ISO2022_SHIFTS = new Set(['\x1b(J', '\x1b(I', '\x1b$@', '\x1b$B'])
function iso2022State (bytes: Uint8Array, previous?: DecoderPending) {
  let shifted = typeof previous === 'object' && previous.shifted
  let prefix = typeof previous === 'object' ? previous.prefix : ''
  for (let i = 0; i < bytes.length; i++) {
    if (!prefix) {
      i = bytes.indexOf(0x1b, i)
      if (i < 0) break
    }
    prefix = bytes[i] === 0x1b ? ESC : prefix + String.fromCharCode(bytes[i])
    if (prefix === ESC || prefix === '\x1b(' || prefix === '\x1b$') continue
    if (prefix === '\x1b(B') shifted = false
    else if (ISO2022_SHIFTS.has(prefix)) shifted = true
    prefix = ''
  }
  return shifted || prefix ? { shifted, prefix } : 0
}

// Track carry on the owner of this decoder. A live serial encoding
// change replaces the decoder, so its predecessor's carry no longer applies.
// Only desktop sessions can move a running terminal to another window.
export function decodeTerminalBytes (data: ArrayBuffer | Uint8Array, state: DecoderState, desktop: boolean) {
  // Decode in streaming mode: slow SSH servers (e.g. embedded router
  // CLIs) often deliver a multi-byte UTF-8 char (CJK = 3 bytes) split
  // across TCP segments, and the server-side idle fast path may forward
  // the first segment immediately. Without { stream: true } the decoder
  // would turn each partial fragment into U+FFFD instead of carrying the
  // trailing bytes over to the next chunk and reassembling the char.
  const bytes = new Uint8Array(data)
  const { decoder } = state
  if (state._trackedDecoder !== decoder) {
    state._decoderPending = 0
    state._trackedDecoder = decoder
  }
  if (desktop && bytes.length && multibyteEncodings.has(decoder.encoding)) {
    // Let the actual decoder decide if the last byte completes a
    // character. Never flush it to check, which would lose its carry
    // on cancellation. An invalid sequence is ambiguous, so wait.
    const prefix = bytes.length > 1 ? decoder.decode(bytes.subarray(0, -1), { stream: true }) : ''
    const last = decoder.decode(bytes.subarray(-1), { stream: true })
    state._decoderPending = !last || last.includes('\ufffd')
    return prefix + last
  }
  // A split ANSI escape can make the ISO decoder throw even in
  // nonfatal mode. Consume its prefix in the tracker either way.
  if (desktop && decoder.encoding === 'iso-2022-jp') state._decoderPending = iso2022State(bytes, state._decoderPending)
  const str = decoder.decode(bytes, { stream: true })
  if (desktop && decoder.encoding === 'utf-8') state._decoderPending = missingUtf8Bytes(bytes, state._decoderPending)
  return str
}
