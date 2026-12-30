/**
 * A block that XMODEM sends again must be the same block.
 *
 * The sender went back by a full packet, also when the last block of the file
 * was shorter. The receiver then got older bytes under the number of the last
 * block, with a valid CRC, and saved a damaged file. When the answer to the
 * last block did not come at all, EOT was sent instead of the block.
 */
process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { XmodemSession, XMODEM_STATE } = require('../../app/server/xmodem')

const EOT = 0x04
const ACK = 0x06
const NAK = 0x15
const CRC = 0x43

// starts to send a file of `size` bytes, `written` gets what goes to the port
function send (t, size, request = CRC) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmodem-resend-'))
  const file = path.join(dir, 'a.bin')
  const data = Buffer.from(Array.from({ length: size }, (_, i) => i % 251))
  fs.writeFileSync(file, data)
  const written = []
  const events = []
  const progress = []
  const session = new XmodemSession(
    { writeRaw: buf => written.push(Buffer.from(buf)) },
    {
      s (msg) {
        events.push(msg.event)
        if (msg.event === 'progress') progress.push(msg.transferred)
      }
    }
  )
  t.after(() => {
    session.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const answer = byte => session.handleData(Buffer.from([byte]))
  session.startSend()
  const done = session.setSendFiles([{ name: 'a.bin', path: file, size }])
  answer(request)
  return { session, written, events, progress, answer, data, file, done }
}

function assertLastBlock (packet, data, blockNumber) {
  const start = (blockNumber - 1) * 128
  const rest = data.subarray(start)
  assert.equal(packet[1], blockNumber)
  assert.deepEqual(packet.subarray(3, 3 + rest.length), rest)
  assert.ok(packet.subarray(3 + rest.length, 3 + 128).every(byte => byte === 0x1A))
}

for (const [mode, request] of [['CRC', CRC], ['checksum', NAK]]) {
  test(`a refused short last block is sent again unchanged, ${mode}`, async t => {
    const { session, written, answer, data, done, events } = send(t, 200, request)
    answer(ACK)
    assertLastBlock(written[1], data, 2)
    answer(NAK)
    answer(NAK)
    assert.deepEqual(written[2], written[1])
    assert.deepEqual(written[3], written[1])
    answer(ACK)
    assert.deepEqual(written.slice(4), [Buffer.from([EOT])])
    assert.equal(session.state, XMODEM_STATE.SENDING)
    assert.ok(!events.includes('file-complete'))
    answer(ACK)
    await done
    assert.deepEqual(events.slice(-2), ['file-complete', 'session-end'])
    assert.equal(session.state, XMODEM_STATE.IDLE)
  })
}

test('a refused full block is sent again unchanged', t => {
  const { written, answer, data } = send(t, 300)
  answer(NAK)
  assert.deepEqual(written[1], written[0])
  answer(ACK)
  answer(NAK)
  assert.deepEqual(written[3], written[2])
  answer(ACK)
  assertLastBlock(written[4], data, 3)
})

test('line noise leaves the original ACK deadline in place', async t => {
  const { session, written, answer, data, done } = send(t, 200)
  t.mock.timers.tick(5000)
  answer(0x00)
  t.mock.timers.tick(4999)
  session.handleData(Buffer.from([0xff, 0x0d]))
  assert.equal(written.length, 1)
  t.mock.timers.tick(1)
  assert.deepEqual(written.slice(1), [written[0]])

  // A real ACK in the same chunk as noise still advances the transfer.
  session.handleData(Buffer.from([0x00, ACK]))
  assertLastBlock(written[2], data, 2)
  answer(ACK)
  answer(ACK) // acknowledge EOT
  await done
  t.mock.timers.tick(10000)
  assert.deepEqual(written.slice(3), [Buffer.from([EOT])])
})

test('NAK and timeout replay the original packet even if the source changes', async t => {
  const { progress, written, answer, data, file, done } = send(t, 200)
  answer(ACK)
  assertLastBlock(written[1], data, 2)
  fs.writeFileSync(file, Buffer.alloc(data.length, 0x42))
  t.mock.timers.tick(3000)
  answer(NAK)
  fs.truncateSync(file, 0)
  t.mock.timers.tick(9999)
  assert.deepEqual(written.slice(2), [written[1]])
  t.mock.timers.tick(1)
  assert.deepEqual(written[3], written[1])
  assert.deepEqual(progress, [128])
  answer(ACK)
  assert.deepEqual(written.slice(4), [Buffer.from([EOT])])
  answer(ACK)
  await done
  assert.equal(progress.at(-1), data.length)
})

for (const size of [200, 256]) {
  test(`a last block without an answer is sent again, not EOT, ${size} bytes`, t => {
    const { written, answer, data } = send(t, size)
    answer(ACK)
    t.mock.timers.tick(10000)
    t.mock.timers.tick(10000)
    assertLastBlock(written[1], data, 2)
    assert.deepEqual(written.slice(2), [written[1], written[1]])
    answer(ACK)
    assert.deepEqual(written.slice(4), [Buffer.from([EOT])])
  })
}

test('sending stops when the last block never gets an answer', async t => {
  const { session, written, events, answer, done } = send(t, 200)
  answer(ACK)
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(10000)
  }
  await done
  // Initial block, final block and its 10 retries, then cancellation.
  assert.deepEqual(written.slice(1, -1), Array(11).fill(written[1]))
  assert.deepEqual(written.at(-1), Buffer.from([0x18, 0x18]))
  assert.ok(events.includes('session-error'))
  assert.ok(!events.includes('file-complete'))
  assert.equal(session.state, XMODEM_STATE.IDLE)
})
