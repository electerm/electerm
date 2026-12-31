const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const { sessionWorkerParent } = require('../../app/server/session-worker-parent')
const { TerminalPortSocket } = require('../../app/server/terminal-port-socket')
const { SessionPortSocket } = require('../../app/server/session-port-socket')

// Electron wraps the transferred port in MessagePortMain in the utility
// process. Its message event carries { data }, unlike Node's MessagePort.
class Port extends EventEmitter {
  sent = []
  start () { this.started = true }
  postMessage (frame) {
    if (this.fails?.(frame)) throw new Error('Port closed before close event')
    this.sent.push(frame)
  }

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

test('a local input boundary follows coalesced output and precedes the next reply', () => {
  const socket = new TerminalPortSocket(() => {})
  const port = new Port()
  socket.attach(port)
  port.receive({ type: 'open' })
  socket.on('input-boundary', () => socket.send('old'))
  socket.on('message', input => socket.send('reply to ' + input))
  port.receive({ type: 'input-boundary' })
  port.receive({ type: 'data', data: 'ls\r' })
  assert.deepEqual(port.sent.slice(1), [
    { type: 'data', data: 'old' },
    { type: 'input-boundary' },
    { type: 'data', data: 'reply to ls\r' }
  ])
  socket.close()
})

test('terminal output waits for parsing without blocking input or resuming unrelated streams', () => {
  const socket = new TerminalPortSocket(() => {})
  const port = new Port()
  const calls = []
  const stream = { pause: () => calls.push('pause'), resume: () => calls.push('resume') }
  socket.outputStreams = [stream, { pause: assert.fail, resume: assert.fail, isPaused: () => true }]
  socket.attach(port)
  port.receive({ type: 'open' })
  const batch = 64 * 1024
  socket.trackOutput(batch - 1)
  assert.equal(socket.shouldDrain(1), true)
  assert.equal(port.sent.length, 1)
  socket.trackOutput(8193)
  assert.equal(socket.shouldDrain(batch - 8193), false)
  assert.equal(socket.shouldDrain(batch - 8192), true)
  assert.deepEqual(calls, [])
  socket.trackOutput(batch - 8192)
  assert.deepEqual(port.sent.map(f => f.type), ['open', 'drain', 'drain'])
  socket.on('message', input => calls.push(input))
  port.receive({ type: 'data', data: '\x03' })
  port.receive({ type: 'drained' })
  assert.deepEqual(calls, ['pause', '\x03', 'resume'])
  socket.trackOutput(batch)
  port.close()
  assert.deepEqual(calls.slice(3), ['pause', 'resume'])

  const next = new Port()
  socket.attach(next)
  next.receive({ type: 'open' })
  socket.trackOutput(batch)
  assert.equal(calls.length, 5)
  socket.trackOutput(batch)
  port.receive({ type: 'drained' })
  assert.equal(calls.at(-1), 'pause')
  next.receive({ type: 'drained' })
  assert.equal(calls.at(-1), 'resume')
  socket.close()
})

test('an SSH interrupt reads only the paused backlog and leaves both drain credits outstanding', async t => {
  const channel = new Readable({ read () {} })
  const socket = new TerminalPortSocket(() => {})
  const port = new Port()
  t.after(() => { socket.close(); channel.destroy() })
  socket.outputStreams = [channel]
  socket.attach(port)
  port.receive({ type: 'open' })
  const logged = []
  const prompt = Buffer.from('^C\r\nready> ')
  channel.on('data', data => {
    logged.push(data)
    socket.sendOutput(data)
    // Even if the channel refills during read(), later bytes aren't stale.
    if (logged.length === 3) channel.push(prompt)
  })
  const batch = 64 * 1024
  channel.push(Buffer.alloc(batch))
  channel.push(Buffer.alloc(batch))
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(channel.isPaused())
  const backlog = Buffer.alloc(batch * 3 + 131, 121)
  channel.push(backlog)
  socket.readInterruptedOutput()
  assert.deepEqual(Buffer.concat(logged.slice(2)), backlog)
  assert.equal(port.sent.at(-1).interrupted, true)
  assert.deepEqual(Buffer.from(port.sent.at(-1).data), backlog)
  assert.equal(channel.readableLength, prompt.length)
  assert.equal(socket.pendingDrains, 2)
  socket.readInterruptedOutput()
  assert.equal(channel.readableLength, prompt.length, 'small bursts are left alone')
  port.receive({ type: 'drained' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(port.sent.at(-1).interrupted, undefined)
  assert.deepEqual(Buffer.from(port.sent.at(-1).data), prompt)
  assert.equal(socket.pendingDrains, 1)
})

test('a move keeps SSH backpressure until the original or replacement port is ready', async t => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  for (const moved of [true, false]) {
    const chunks = Array.from({ length: 45 }, (_, i) => Buffer.alloc(32 * 1024, i))
    const channel = Readable.from(chunks)
    const socket = new TerminalPortSocket(() => {})
    t.after(() => { socket.close(); channel.destroy() })
    socket.outputStreams = [channel]
    const source = new Port()
    socket.attach(source)
    source.receive({ type: 'open' })
    channel.on('data', chunk => socket.sendOutput(chunk))
    await tick()
    assert.equal(channel.isPaused(), true)
    source.receive({ type: 'suspend' })
    await tick()
    assert.equal(channel.isPaused(), true)
    assert.equal(socket.replay.length, 0)
    const target = moved ? new Port() : source
    if (moved) {
      source.close()
      socket.attach(target)
      await tick()
      assert.equal(channel.isPaused(), true)
    }
    target.receive({ type: 'open' })
    await tick()
    while (socket.pendingDrains) {
      target.receive({ type: 'drained' })
      await tick()
    }
    const frames = moved ? source.sent.concat(target.sent) : source.sent
    const bytes = frames.filter(f => f.type === 'data').map(f => Buffer.from(f.data)[0])
    assert.deepEqual(bytes, chunks.map(chunk => chunk[0]))
  }
})

test('non-SSH streams pause only for a busy handoff and resume without truncation', async t => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  for (const moved of [true, false]) {
    const channel = new Readable({ read () {} })
    const socket = new TerminalPortSocket(() => {})
    t.after(() => { socket.close(); channel.destroy() })
    socket.moveStreams = [channel]
    const source = new Port()
    socket.attach(source)
    source.receive({ type: 'open' })
    channel.on('data', chunk => socket.sendOutput(chunk))
    await tick()
    assert.equal(!!socket.shouldDrain(65536), false)
    source.receive({ type: 'suspend' })
    channel.push(Buffer.from('head'))
    assert.equal(channel.isPaused(), false, 'allow a short-lived PTY to exit')
    const burst = Buffer.alloc(32768, 65)
    for (let i = 0; i < 45; i++) channel.push(burst)
    channel.push(Buffer.from('tail'))
    await tick()
    assert.equal(channel.isPaused(), true)
    const target = moved ? new Port() : source
    if (moved) {
      source.close()
      socket.attach(target)
      assert.equal(channel.isPaused(), true)
    }
    target.receive({ type: 'open' })
    await tick()
    assert.equal(channel.isPaused(), false)
    assert.equal(socket.pendingDrains, 0)
    const data = target.sent.filter(f => f.type === 'data').map(f => Buffer.from(f.data))
    assert.equal(Buffer.concat(data).toString(), 'head' + 'A'.repeat(45 * 32768) + 'tail')
  }
})

test('suspending a tab separates its snapshot from output replayed on move or cancellation', () => {
  for (const moved of [true, false]) {
    const socket = new TerminalPortSocket(() => {})
    const source = new Port()
    const input = []
    socket.on('message', data => input.push(data))
    socket.attach(source)
    source.receive({ type: 'open' })
    socket.send('before')
    source.receive({ type: 'suspend' })
    socket.send('during')
    source.receive({ type: 'data', data: 'ignored' })
    assert.deepEqual(source.sent, [
      { type: 'open' }, { type: 'data', data: 'before' }, { type: 'suspended' }
    ])
    const target = moved ? new Port() : source
    if (moved) socket.attach(target)
    target.receive({ type: 'open' })
    target.receive({ type: 'open' })
    target.receive({ type: 'data', data: 'live' })
    socket.send('after')
    assert.deepEqual(target.sent.slice(moved ? 0 : 3), [
      { type: 'open' }, { type: 'data', data: 'during' }, { type: 'data', data: 'after' }
    ])
    assert.deepEqual(input, ['live'])
    socket.close()
  }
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

test('a failed terminal write detaches, retains the failed bytes and resumes after a partial replay', () => {
  const socket = new TerminalPortSocket(() => {})
  const live = new Port()
  socket.attach(live)
  live.receive({ type: 'open' })
  live.fails = () => true
  const output = Uint8Array.of(1, 2, 3)
  socket.send(output)
  output.fill(9)
  assert.equal(socket.port, null)
  assert.equal(socket.readyState, 1)
  socket.send('exit status')
  socket.end()

  const unavailable = new Port()
  unavailable.fails = () => true
  socket.attach(unavailable)
  unavailable.receive({ type: 'open' })
  assert.equal(socket.port, null)

  const partial = new Port()
  partial.fails = frame => frame.data === 'exit status'
  socket.attach(partial)
  partial.receive({ type: 'open' })
  assert.deepEqual(partial.sent.map(frame => frame.type), ['open', 'data'])
  assert.deepEqual(new Uint8Array(partial.sent[1].data), Uint8Array.of(1, 2, 3))
  assert.equal(socket.readyState, 2)
  assert.equal(socket.replayBytes, Buffer.byteLength('exit status'))

  const recovered = new Port()
  socket.attach(recovered)
  live.receive({ type: 'close' })
  recovered.receive({ type: 'open' })
  assert.deepEqual(recovered.sent, [{ type: 'open' }, { type: 'data', data: 'exit status' }, { type: 'close' }])
  assert.equal(socket.readyState, 3)
})

test('oversized detached frames mark an ordered gap and preserve the surrounding output', () => {
  const limit = 1024 * 1024
  for (const size of [limit, limit - 10]) {
    const socket = new TerminalPortSocket(() => {})
    socket.send(Buffer.alloc(size, 7))
    socket.send(Buffer.alloc(limit + 1))
    socket.send('x'.repeat(limit + 1))
    if (size < limit) socket.send('later')
    const port = new Port()
    socket.attach(port)
    port.receive({ type: 'open' })
    const [, before, gap, ...after] = port.sent
    assert.equal(before.data.byteLength, size)
    assert.ok(Buffer.from(before.data).equals(Buffer.alloc(size, 7)))
    assert.match(Buffer.from(gap.data).toString(), /earlier output was lost/)
    assert.deepEqual(after.map(frame => frame.data), size < limit ? ['later'] : [])
    socket.close()
  }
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

test('a failed session port post completes file or graphics cleanup once', () => {
  for (const graphics of [false, true]) {
    for (const failure of ['open', 'data', 'close']) {
      const port = new Port()
      port.fails = frame => frame.type === failure
      let opens = 0
      const closed = []
      const ws = new SessionPortSocket(port, '', graphics, () => { opens++ })
      ws.on('close', code => closed.push(code))
      port.receive({ type: 'open' })
      ws.send(Buffer.alloc(128))
      ws.close()
      port.close()
      assert.equal(opens, failure === 'open' ? 0 : 1)
      assert.deepEqual(closed, [failure === 'close' ? 1000 : 1006])
      assert.equal(ws.readyState, ws.CLOSED)
      assert.equal(ws.bufferedAmount, 0)
    }
  }
})

test('terminal handoff and explicit close still finish when the close frame cannot be posted', () => {
  const socket = new TerminalPortSocket(() => {})
  const first = new Port()
  first.fails = frame => frame.type === 'close'
  socket.attach(first)
  first.receive({ type: 'open' })
  const second = new Port()
  second.fails = first.fails
  socket.attach(second)
  second.receive({ type: 'open' })
  assert.equal(socket.opened, true)
  let closes = 0
  socket.on('close', () => { closes++ })
  socket.close()
  assert.equal(socket.port, null)
  assert.equal(closes, 1)
})
