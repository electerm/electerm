const ESC = String.fromCharCode(27)

export function isTerminalReport (data: unknown) {
  if (typeof data !== 'string' || !data.startsWith(ESC)) return false
  const report = data.slice(1)
  // xterm answers queries via onData while parsing the write. Match only
  // complete replies so keys, pastes and mixed input still cancel Expect.
  if (report.startsWith('[')) {
    const csi = report.slice(1)
    return /^(?:[IO]|0n|\??\d+;\d+R|\?(?:1;2|6)c|>\d+;\d+;\d+c)$/.test(csi) ||
      /^(?:\??\d+;\d+\$y|\?997;\d+n|\?\d+u|[468];\d+;\d+t)$/.test(csi)
  }
  if (!report.endsWith(ESC + '\\')) return false
  const payload = report.slice(0, -2)
  return /^\](?:1[012]|4;\d+);rgb:[\da-f]{2,4}(?:\/[\da-f]{2,4}){2}$/i.test(payload) ||
    /^P(?:>\|xterm\.js\([\w.-]+\)|0\$r|1\$r[\d; "]+[mpqr])$/.test(payload)
}

// OSC 633 frames are recognised as a stream, not per chunk: the pty splits
// output at arbitrary byte boundaries, so the prefix, the payload and the
// terminator (BEL or ST) can each land in a different chunk. A chunk-local
// prefix search both missed valid frames split inside the prefix and accepted
// an unterminated prefix as "integration confirmed".
const OSC633_PREFIX = ESC + ']633;'
// Bound on the partial-frame tail carried across chunks, and on how far ahead
// a terminator is looked for. A "frame" longer than this is garbage, not a
// cwd report; carrying it without limit would grow the buffer forever.
const MAX_OSC633_CARRY = 8192

// Find the first complete OSC 633 frame in `buf` - prefix, payload and
// terminator (BEL or ST). A bare prefix proves nothing: the sequence may be
// split across chunks, or never terminate at all. `hasCwd` is true only when
// some complete frame in `buf` carries a non-empty `P;Cwd=` payload: that is
// what proves the prompt hook is live AND reporting a path. A lone prompt
// marker (`A`) ends the hiding window (the hook is talking) but does not
// confirm the injection - the two questions are deliberately separate.
export function findOsc633Frame (buf: string) {
  let start = -1
  let lastEnd = 0
  let hasCwd = false
  let at = buf.indexOf(OSC633_PREFIX)
  while (at !== -1) {
    const payloadStart = at + OSC633_PREFIX.length
    const limit = Math.min(buf.length, payloadStart + MAX_OSC633_CARRY)
    let end = -1
    for (let i = payloadStart; i < limit; i++) {
      const ch = buf[i]
      if (ch === '\x07') {
        end = i + 1
        break
      }
      if (ch === ESC && buf[i + 1] === '\\') {
        end = i + 2
        break
      }
      // Control bytes aren't path data. In particular, ESC, CAN and SUB
      // interrupt this OSC before a subsequent sequence's terminator.
      if (ch < ' ' || (ch >= '\x7f' && ch <= '\x9f')) break
    }
    if (end !== -1) {
      if (start === -1) start = at
      lastEnd = end
      const payload = buf.slice(payloadStart, end - (buf[end - 1] === '\\' ? 2 : 1))
      if (payload.startsWith('P;Cwd=') && payload.length > 'P;Cwd='.length) {
        hasCwd = true
      }
    }
    at = buf.indexOf(OSC633_PREFIX, at + 1)
  }
  return start === -1 ? null : { start, lastEnd, hasCwd }
}

// The tail of `buf` that may be the beginning of an OSC 633 frame whose
// rest has not arrived yet: an unterminated prefix, or a proper prefix of
// the prefix itself (the chunk ended mid-`ESC]633;`). Carried into the next
// chunk so a frame split at any byte boundary is still recognised.
export function osc633PartialTail (buf: string) {
  const i = buf.lastIndexOf(OSC633_PREFIX)
  if (i !== -1 && buf.length - i <= MAX_OSC633_CARRY) {
    return buf.slice(i)
  }
  for (let n = Math.min(OSC633_PREFIX.length - 1, buf.length); n > 0; n--) {
    if (buf.endsWith(OSC633_PREFIX.slice(0, n))) {
      return buf.slice(buf.length - n)
    }
  }
  return ''
}
