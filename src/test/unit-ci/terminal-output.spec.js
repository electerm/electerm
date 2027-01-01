const { test } = require('node:test')
const assert = require('node:assert/strict')
const { decodeTerminalBytes } = require('../../client/components/terminal/output-decoder.ts')
const { trailingModePrefix, trimBacklog } = require('../../client/components/terminal/output-backlog.ts')
const { findOsc633Frame, osc633PartialTail } = require('../../client/components/terminal/terminal-reports.ts')

test('interleaved desktop streams keep independent decoder carry', () => {
  const left = { decoder: new TextDecoder() }
  const right = { decoder: new TextDecoder() }
  const bytes = new TextEncoder().encode('界')
  assert.equal(decodeTerminalBytes(bytes.slice(0, 1), left, true), '')
  assert.equal(decodeTerminalBytes(bytes.slice(0, 2), right, true), '')
  assert.equal(left._decoderPending, 2)
  assert.equal(right._decoderPending, 1)
  assert.equal(decodeTerminalBytes(bytes.slice(1), left, true), '界')
  assert.equal(left._decoderPending, 0)
  assert.equal(decodeTerminalBytes(bytes.slice(2), right, true), '界')
  assert.equal(right._decoderPending, 0)
})

test('a mode split at a backlog boundary retains only its final value in stream order', () => {
  const prefix = trailingModePrefix('previous output\x1b[?20')
  const text = '04h\x1b[?25h\x1b[?2004l' + 'x'.repeat(1024) + '\r\n$ '
  const { output, dropped } = trimBacklog(text, 128, prefix, 2048)
  assert.ok(output.startsWith('\x18\x1b[?25h\x1b[?2004l'))
  assert.ok(output.endsWith('$ '))
  assert.equal(dropped, text.length - 2)
})

test('oversized OSC data is dropped without losing the start of the next frame', () => {
  const oversized = '\x1b]633;P;Cwd=' + 'x'.repeat(8192) + '\x1b]63'
  assert.equal(findOsc633Frame(oversized), null)
  const carry = osc633PartialTail(oversized)
  assert.equal(carry, '\x1b]63')
  const next = carry + '3;A\x07\x1b]633;P;Cwd=/tmp\x1b\\'
  assert.deepEqual(findOsc633Frame(next), { start: 0, lastEnd: next.length, hasCwd: true })
})
