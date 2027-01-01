const { test } = require('node:test')
const assert = require('node:assert/strict')

test('VNC reads all screens without consuming the noVNC resize message', async () => {
  const { watchDesktopSize } = await import('../../client/components/vnc/desktop-size.ts')
  // The receive queue can have a non-zero offset and only part of an update.
  const bytes = Buffer.alloc(40).subarray(3, 39)
  bytes[0] = 2
  bytes.writeUInt32BE(0x87654321, 4)
  bytes.writeUInt16BE(1920, 12)
  bytes.writeUInt16BE(1080, 14)
  bytes.writeUInt32BE(0x80000001, 16)
  bytes.writeUInt32BE(2, 20)
  bytes.writeUInt16BE(1920, 24)
  bytes.writeUInt16BE(16, 26)
  bytes.writeUInt16BE(1280, 28)
  bytes.writeUInt16BE(720, 30)
  let available = 2
  let calls = 0
  const events = []
  const rfb = {
    _sock: {
      rQwait: (_, length) => available < length,
      rQpeek8: () => bytes[0],
      rQpeekBytes (length, copy) {
        assert.equal(length, bytes.length)
        assert.equal(copy, false)
        return bytes
      }
    },
    dispatchEvent: event => events.push(event),
    _handleExtendedDesktopSize () {
      calls++
      assert.equal(this, rfb)
      assert.equal(this.screens, events[0].detail)
      assert.equal(this._sock.rQpeek8(), 2)
      return true
    }
  }
  watchDesktopSize(rfb)
  assert.equal(rfb._handleExtendedDesktopSize(), false)
  available = bytes.length - 1
  assert.equal(rfb._handleExtendedDesktopSize(), false)
  assert.equal(events.length, 0)
  assert.equal(calls, 0)
  available++
  assert.equal(rfb._handleExtendedDesktopSize(), true)
  assert.equal(calls, 1)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'screens')
  assert.deepEqual(rfb.screens, [
    { id: 0x87654321, x: 0, y: 0, width: 1920, height: 1080, flags: 0x80000001 },
    { id: 2, x: 1920, y: 16, width: 1280, height: 720, flags: 0 }
  ])
})
