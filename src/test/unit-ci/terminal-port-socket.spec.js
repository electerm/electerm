const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { sessionWorkerParent } = require('../../app/server/session-worker-parent')
const { TerminalPortSocket } = require('../../app/server/terminal-port-socket')
const { SessionPortSocket } = require('../../app/server/session-port-socket')

// Electron wraps the transferred port in MessagePortMain in the utility
// process. Its message event carries { data }, unlike Node's MessagePort.
class Port extends EventEmitter {
  sent = []
  start () { this.started = true }
  postMessage (frame) { this.sent.push(frame) }
  receive (frame) { this.emit('message', { data: frame }) }
  close () { this.emit('close') }
}

test('port handshake precedes output and preserves binary boundaries and control strings', () => {
  let opens = 0
  const socket = new TerminalPortSocket(() => { opens++ })
  const port = new Port()
  socket.send(Buffer.from('xhello!').subarray(1, 6))
  socket.attach(port)
  const received = []
  socket.on('message', data => received.push(data))
  port.receive({ type: 'data', data: 'early' })
  assert.deepEqual(port.sent, [])
  assert.equal(port.started, true)
  port.receive({ type: 'open' })
  port.receive({ type: 'open' })
  assert.equal(opens, 1)
  assert.equal(port.sent[0].type, 'open')
  assert.equal(Buffer.from(port.sent[1].data).toString(), 'hello')
  socket.send('{"action":"session-exit"}')
  assert.equal(port.sent[2].data, '{"action":"session-exit"}')
  port.receive({ type: 'data', data: 'ls' })
  port.receive({ type: 'data', data: Uint8Array.from([0, 128, 255]).buffer })
  port.receive({ type: 'data', data: Uint8Array.from([5, 6, 7]).subarray(1) })
  assert.deepEqual(received, ['ls', Buffer.from([0, 128, 255]), Buffer.from([6, 7])])
  socket.close()
})

test('endpoint loss allows reattachment with bounded replay and stale-port events have no effect', () => {
  const socket = new TerminalPortSocket(() => {})
  const first = new Port()
  const second = new Port()
  const received = []
  let closes = 0
  socket.on('message', data => received.push(data))
  socket.on('close', () => { closes++ })
  socket.attach(first)
  first.receive({ type: 'open' })
  first.close()
  socket.send(Buffer.alloc(1024 * 1024))
  socket.send(Buffer.from('new output'))
  socket.attach(second)
  first.receive({ type: 'close' })
  first.receive({ type: 'data', data: 'old' })
  first.close()
  second.receive({ type: 'open' })
  second.receive({ type: 'data', data: 'current' })
  assert.equal(closes, 0)
  assert.deepEqual(received, ['current'])
  assert.equal(second.sent.length, 3)
  assert.equal(second.sent[0].type, 'open')
  assert.match(Buffer.from(second.sent[1].data).toString(), /earlier output was lost/)
  assert.equal(Buffer.from(second.sent[2].data).toString(), 'new output')
  second.receive({ type: 'close' })
  assert.equal(closes, 1)
  assert.equal(second.sent[3].type, 'close')
})

test('replacing a live port ends the old attachment and explicit close before open ends the session', () => {
  const socket = new TerminalPortSocket(() => {})
  const first = new Port()
  const second = new Port()
  socket.attach(first)
  first.receive({ type: 'open' })
  socket.attach(second)
  assert.equal(first.sent[1].type, 'close')
  first.receive({ type: 'close' })
  assert.equal(socket.readyState, 1)
  second.receive({ type: 'close' })
  assert.equal(socket.readyState, 3)
  assert.deepEqual(second.sent, [{ type: 'close' }])
})

test('an exited shell delivers its final output and status on first attach or reattach, then closes', () => {
  for (const reattach of [false, true]) {
    const socket = new TerminalPortSocket(() => {})
    if (reattach) {
      const previous = new Port()
      socket.attach(previous)
      previous.receive({ type: 'open' })
      previous.close()
    }
    const status = JSON.stringify({ action: 'session-exit', code: 1 })
    socket.send(Buffer.from('final line'))
    socket.send(status)
    socket.end()
    socket.send('after exit')
    assert.equal(socket.readyState, 2)
    const port = new Port()
    socket.attach(port)
    assert.deepEqual(port.sent, [])
    port.receive({ type: 'open' })
    assert.deepEqual(port.sent.map(frame => frame.type), ['open', 'data', 'data', 'close'])
    assert.equal(Buffer.from(port.sent[1].data).toString(), 'final line')
    assert.equal(port.sent[2].data, status)
    assert.equal(socket.readyState, 3)
    assert.equal(socket.replay.length, 0)
  }
})

test('unclaimed final frames expire or can be discarded by explicit close', async () => {
  for (const cancel of [false, true]) {
    const socket = new TerminalPortSocket(() => {}, 5)
    const closed = new Promise(resolve => socket.on('close', resolve))
    socket.send('queued')
    socket.end()
    const port = new Port()
    socket.attach(port)
    if (cancel) {
      port.receive({ type: 'close' })
      assert.equal(socket.readyState, 3)
    } else {
      // The production timer is unref'd so keep the test process alive.
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await closed
    assert.equal(socket.readyState, 3)
    assert.deepEqual(port.sent, [{ type: 'close' }])
    assert.equal(socket.replay.length, 0)
  }
})

test('unrecovered endpoint loss expires and explicit session end during detach wins immediately', async () => {
  for (const ended of [false, true]) {
    const socket = new TerminalPortSocket(() => {}, 5)
    const port = new Port()
    let closes = 0
    socket.on('close', () => { closes++ })
    socket.attach(port)
    port.receive({ type: 'open' })
    port.close()
    assert.equal(closes, 0)
    if (ended) {
      socket.close()
      assert.equal(closes, 1)
    }
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(closes, 1)
  }
})

test('worker parent delivers utility messages and transferred ports through the common RPC interface', () => {
  const parentPort = new Port()
  const parent = sessionWorkerParent({ parentPort })
  const terminal = new Port()
  const request = { type: 'attach-session-port', pid: 'tab', route: 'terminals', id: 'tab' }
  let received
  parent.on('message', (...args) => { received = args })
  parentPort.emit('message', { data: request, ports: [terminal] })
  assert.deepEqual(received, [request, [terminal]])
  parent.send({ serverInited: true })
  assert.deepEqual(parentPort.sent, [{ serverInited: true }])
  const nodeFork = new EventEmitter()
  assert.equal(sessionWorkerParent(nodeFork), nodeFork)
})

test('graphical channels negotiate a protocol, deliver binary frames, and preserve close reasons', () => {
  const port = new Port()
  const received = []
  const socket = new SessionPortSocket(port, 'binary', true, ws => {
    ws.on('message', bytes => received.push(bytes))
    ws.send(Buffer.from('xRFB!').subarray(1, 4))
  })
  port.receive({ type: 'open' })
  assert.deepEqual(port.sent[0], { type: 'open', protocol: 'binary' })
  assert.equal(Buffer.from(port.sent[1].data).toString(), 'RFB')
  assert.equal(socket.bufferedAmount, 3)
  port.receive({ type: 'ack', bytes: 3 })
  assert.equal(socket.bufferedAmount, 0)
  port.receive({ type: 'data', data: Uint8Array.from([0, 255]) })
  assert.deepEqual(received, [Buffer.from([0, 255])])
  socket.close(4000, 'target refused the connection')
  assert.deepEqual(port.sent[2], { type: 'close', code: 4000, reason: 'target refused the connection' })
  assert.equal(socket.readyState, socket.CLOSED)
})

test('native endpoint loss closes only that stream and slow graphics consumers apply backpressure', () => {
  const first = new Port()
  const second = new Port()
  const a = new SessionPortSocket(first, '', true, () => {})
  const b = new SessionPortSocket(second, '', true, () => {})
  let paused = false
  a.setReadStream({ pause () { paused = true }, resume () { paused = false } })
  first.receive({ type: 'open' })
  second.receive({ type: 'open' })
  a.send(Buffer.alloc(4 * 1024 * 1024 + 1))
  assert.equal(paused, true)
  first.receive({ type: 'ack', bytes: a.bufferedAmount })
  assert.equal(paused, false)
  let code
  a.on('close', n => { code = n })
  first.close()
  assert.equal(code, 1006)
  assert.equal(b.readyState, 1)
  b.close()
})
