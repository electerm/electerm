const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')

// Give the Node 22 renderer fixture the CloseEvent fields that Chromium emits.
if (typeof globalThis.CloseEvent === 'undefined') {
  before(() => {
    globalThis.CloseEvent = class extends Event {
      constructor (type, init) {
        super(type)
        Object.assign(this, init)
      }
    }
  })
  after(() => { delete globalThis.CloseEvent })
}

async function desktop (route = 'terminals') {
  const { installSessionPort } = await import('../../client/entry/session-port.ts')
  const win = new EventTarget()
  const requests = []
  Object.assign(win, {
    et: {},
    crypto: globalThis.crypto,
    location: new URL('http://127.0.0.1:5570'),
    WebSocket: class { constructor (url) { this.url = url } },
    api: {
      releaseSession: async () => {},
      requestSessionPort: (pid, token, requestId, channel) => new Promise((resolve, reject) => {
        requests.push({ pid, token, requestId, channel, resolve, reject })
      })
    }
  })
  installSessionPort(win)
  function deliver (request, port, props) {
    const event = Object.assign(new Event('message'), {
      source: win,
      origin: win.location.origin,
      data: { type: 'electerm-session-port', requestId: request.requestId },
      ports: [port],
      ...props
    })
    win.dispatchEvent(event)
  }
  const session = { pid: 'pid', attachToken: 'capability-secret' }
  const socket = route ? win.et.openSessionSocket(session, { route, id: 'pid', query: {}, protocols: [] }) : null
  async function attach (index) {
    const { port1, port2 } = new MessageChannel()
    const opened = once(port2, 'message')
    deliver(requests[index], port1)
    assert.deepEqual(await opened, [{ type: 'open' }])
    requests[index].resolve()
    return port2
  }
  return { win, socket, session, requests, deliver, attach }
}

test('web sessions keep their own connection URL and desktop requires a capability', async t => {
  const { ownSession, openTerminalSocket } = await import('../../client/components/terminal/terminal-transport.ts')
  const host = { openSessionSocket: t.mock.fn(() => 'ipc'), releaseSession: t.mock.fn(async () => {}) }
  const getUrl = t.mock.fn(port => 'wss://host.example/base/terminals/tab?port=' + port)
  const session = { pid: 'pid', attachToken: 'secret' }
  assert.throws(() => ownSession({ port: 99 }, host), /Desktop session unavailable/)
  assert.throws(() => openTerminalSocket({ pid: 'pid' }, host, getUrl), /Desktop session unavailable/)
  assert.equal(host.openSessionSocket.mock.callCount(), 0)
  const controller = new AbortController()
  assert.equal(ownSession(session, host, controller.signal), session)
  assert.equal(openTerminalSocket(session, host, getUrl), 'ipc')
  assert.equal(getUrl.mock.callCount(), 0)
  assert.deepEqual(host.openSessionSocket.mock.calls[0].arguments, [
    session, { route: 'terminals', id: 'pid', query: {}, protocols: [] }
  ])
  controller.abort()
  assert.equal(host.releaseSession.mock.callCount(), 1)
  assert.equal(ownSession(session, host, controller.signal), undefined)
  assert.equal(host.releaseSession.mock.callCount(), 2)
  const web = { port: 99 }
  assert.equal(ownSession(web, {}), web)
  t.mock.method(globalThis, 'WebSocket', function (url) { return { url } })
  assert.equal(openTerminalSocket(web, {}, getUrl).url, 'wss://host.example/base/terminals/tab?port=99')
})

test('the scoped handshake opens asynchronously and preserves ordered text and bytes', async () => {
  const { socket, requests, deliver, attach } = await desktop()
  const request = requests[0]
  assert.equal(request.pid, 'pid')
  assert.equal(request.token, 'capability-secret')
  assert.throws(() => socket.send('early'), { name: 'InvalidStateError' })
  const foreignPort = { postMessage: assert.fail, close: assert.fail }
  deliver(request, foreignPort, { source: {} })
  deliver(request, foreignPort, { origin: 'http://elsewhere.example' })
  const peer = await attach(0)
  assert.equal(socket.readyState, WebSocket.CONNECTING)
  const opened = new Promise(resolve => { socket.onopen = resolve })
  peer.postMessage({ type: 'open' })
  await opened
  assert.equal(socket.readyState, WebSocket.OPEN)
  const received = []
  const messages = new Promise(resolve => {
    socket.addEventListener('message', e => {
      received.push(e.data)
      if (received.length === 2) resolve()
    })
  })
  peer.postMessage({ type: 'data', data: '{"action":"session-exit"}' })
  peer.postMessage({ type: 'data', data: new Uint8Array([9, 128, 255, 7]).subarray(1, 3) })
  await messages
  assert.equal(received[0], '{"action":"session-exit"}')
  assert.ok(received[1] instanceof ArrayBuffer)
  assert.deepEqual([...new Uint8Array(received[1])], [128, 255])
  const input = once(peer, 'message')
  socket.send('\u001b[A')
  assert.deepEqual(await input, [{ type: 'data', data: '\u001b[A' }])
  const close = once(peer, 'message')
  socket.close()
  assert.deepEqual(await close, [{ type: 'close' }])
  assert.equal(socket.readyState, WebSocket.CLOSED)
  peer.close()
})

test('closing while a port is in transit explicitly ends the new session', async () => {
  const { socket, requests, deliver } = await desktop()
  const { port1, port2 } = new MessageChannel()
  const close = once(port2, 'message')
  socket.close()
  assert.equal(socket.readyState, WebSocket.CLOSING)
  deliver(requests[0], port1)
  assert.deepEqual(await close, [{ type: 'close' }])
  assert.equal(socket.readyState, WebSocket.CLOSED)
  port2.close()
})

test('an attach deadline settles the socket and tears down a late port', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { socket, requests, deliver } = await desktop()
  const ended = new Promise(resolve => { socket.onclose = resolve })
  t.mock.timers.tick(10000)
  assert.equal((await ended).code, 1006)
  const { port1, port2 } = new MessageChannel()
  const close = once(port2, 'message')
  deliver(requests[0], port1)
  assert.deepEqual(await close, [{ type: 'close' }])
  port2.close()
})

test('a desktop input boundary distinguishes queued output from the next reply', async t => {
  const { socket, attach } = await desktop()
  const peer = await attach(0)
  t.after(() => { socket.close(); peer.close() })
  const open = once(socket, 'open')
  peer.postMessage({ type: 'open' })
  await open
  const boundary = once(peer, 'message')
  socket.markInputBoundary()
  assert.deepEqual(await boundary, [{ type: 'input-boundary' }])
  const pending = []
  socket.addEventListener('message', () => pending.push(socket.pendingInputBoundaries))
  const received = once(socket, 'message')
  peer.postMessage({ type: 'data', data: 'old' })
  peer.postMessage({ type: 'input-boundary' })
  peer.postMessage({ type: 'data', data: 'new' })
  await received
  await once(socket, 'message')
  assert.deepEqual(pending, [1, 0])
})

test('only an opted-in Ctrl+C asks the SSH worker to mark old output', async t => {
  const { socket, attach } = await desktop()
  const peer = await attach(0)
  t.after(() => { socket.close(); peer.close() })
  const open = once(socket, 'open')
  peer.postMessage({ type: 'open' })
  await open
  for (const [data, allowed, interrupt] of [['\x03', false, false], ['a\x03', true, false], ['\x03', true, true]]) {
    socket.canInterruptOutput = () => allowed
    const input = once(peer, 'message')
    socket.send(data)
    const [frame] = await input
    assert.equal(frame.data, data)
    assert.equal(!!frame.interrupt, interrupt)
  }
  for (const interrupted of [true, false]) {
    const received = once(socket, 'message')
    peer.postMessage({ type: 'data', data: Uint8Array.of(65), interrupted })
    const [event] = await received
    assert.equal(!!event.interrupted, interrupted)
    assert.deepEqual(new Uint8Array(event.data), Uint8Array.of(65))
  }
})

test('a move waits for xterm to drain and resumes the same port on cancellation', async t => {
  const { socket, requests, attach } = await desktop()
  const peer = await attach(0)
  t.after(() => { socket.close(); peer.close() })
  const open = once(socket, 'open')
  peer.postMessage({ type: 'open' })
  await open
  const order = []
  socket.onmessage = event => order.push(event.data)
  const drain = new Promise(resolve => { socket.onTerminalDrain = resolve })
  const request = once(peer, 'message')
  const suspended = socket.suspendForMove().then(ok => order.push(ok))
  assert.equal(socket.suspendForMove(), false)
  assert.equal(socket.send('before suspend acknowledgement'), false)
  assert.deepEqual(await request, [{ type: 'suspend' }])
  peer.postMessage({ type: 'data', data: 'last output' })
  peer.postMessage({ type: 'suspended' })
  const parsed = await drain
  await Promise.resolve()
  assert.deepEqual(order, ['last output'])
  assert.equal(socket.send('ignored'), false)
  parsed()
  await suspended
  assert.deepEqual(order, ['last output', true])

  const resume = once(peer, 'message')
  socket.finishMove(false)
  assert.deepEqual(await resume, [{ type: 'open' }])
  assert.equal(socket.send('before resume acknowledgement'), false)
  const restored = once(socket, 'reattached')
  peer.postMessage({ type: 'open' })
  await restored
  const input = once(peer, 'message')
  socket.send('live')
  assert.deepEqual(await input, [{ type: 'data', data: 'live' }])
  assert.equal(requests.length, 1)
})

test('a successful move closes only the renderer port, without terminating or reclaiming the shell', async t => {
  const { socket, requests, attach } = await desktop()
  const peer = await attach(0)
  t.after(() => { socket.close(); peer.close() })
  const open = once(socket, 'open')
  peer.postMessage({ type: 'open' })
  await open
  const frames = []
  peer.on('message', frame => frames.push(frame))
  const request = once(peer, 'message')
  const suspended = socket.suspendForMove()
  await request
  peer.postMessage({ type: 'suspended' })
  assert.equal(await suspended, true)
  socket.onclose = assert.fail
  const closed = once(peer, 'close')
  socket.finishMove(true)
  socket.close()
  await closed
  assert.equal(socket.readyState, WebSocket.CLOSED)
  assert.deepEqual(frames, [{ type: 'suspend' }])
  assert.equal(requests.length, 1)
})

test('a dropped port reattaches the same socket and discards input typed in the gap', async () => {
  const { socket, requests, attach } = await desktop()
  let opens = 0
  socket.onopen = () => { opens++ }
  const first = await attach(0)
  const opened = once(socket, 'open')
  first.postMessage({ type: 'open' })
  await opened
  const pending = new Promise(resolve => { socket.onTerminalDrain = resolve })
  first.postMessage({ type: 'drain' })
  const parsed = await pending
  const retry = once(socket, 'reattaching')
  first.close()
  await retry
  assert.equal(requests.length, 2)
  assert.equal(requests[1].pid, requests[0].pid)
  assert.equal(requests[1].token, requests[0].token)
  assert.notEqual(requests[1].requestId, requests[0].requestId)
  socket.send('never replay')
  const second = await attach(1)
  socket.send('also too early')
  const resumed = once(socket, 'reattached')
  second.postMessage({ type: 'open' })
  await resumed
  assert.equal(opens, 1)
  const input = once(second, 'message')
  // Completing the old parse must not credit the replacement port.
  parsed()
  socket.send('after resume')
  assert.deepEqual(await input, [{ type: 'data', data: 'after resume' }])
  socket.onTerminalDrain = done => { done(); done() }
  const ack = once(second, 'message')
  second.postMessage({ type: 'drain' })
  assert.deepEqual(await ack, [{ type: 'drained' }])
  const afterDrain = once(second, 'message')
  socket.send('after drain')
  assert.deepEqual(await afterDrain, [{ type: 'data', data: 'after drain' }])
  const retryAgain = once(socket, 'reattaching')
  second.close()
  await retryAgain
  const third = await attach(2)
  const ended = new Promise(resolve => { socket.onclose = resolve })
  // Losing the replacement before its open acknowledgement ends this attempt.
  third.close()
  assert.equal((await ended).code, 1006)
  assert.equal(requests.length, 3)
})

test('failed attachment reports error then close, and a backend close never retries', async () => {
  const { socket, requests } = await desktop()
  const events = []
  socket.onerror = () => events.push('error')
  const closed = new Promise(resolve => { socket.onclose = () => { events.push('close'); resolve() } })
  requests[0].reject(new Error('worker exited'))
  await closed
  assert.deepEqual(events, ['error', 'close'])
  assert.equal(requests.length, 1)
  const next = await desktop()
  const peer = await next.attach(0)
  const ended = once(next.socket, 'close')
  peer.postMessage({ type: 'close' })
  assert.equal((await ended)[0].wasClean, true)
  assert.equal(next.requests.length, 1)
  peer.close()
})

test('noVNC gets its raw channel and the graphics libraries open isolated binary streams', async () => {
  const { win, session, requests, attach } = await desktop(null)
  const Socket = win.WebSocket // A lazy-loaded vendor can retain this before it gets its URL.
  const size = { width: 800, height: 600 }
  const vnc = win.et.graphicsTarget(session, 'vnc', size)
  // noVNC Websock.attach requires these properties on the object or its
  // immediate prototype, including the on* slots before it assigns them.
  const props = [...Object.keys(vnc), ...Object.getOwnPropertyNames(Object.getPrototypeOf(vnc))]
  for (const key of ['send', 'close', 'binaryType', 'onerror', 'onmessage', 'onopen', 'protocol', 'readyState']) {
    assert.ok(props.includes(key), key)
  }
  const spiceUrl = win.et.graphicsTarget(session, 'spice', size)
  const spice = new Socket(spiceUrl, 'binary')
  const display = new Socket(spice.url, 'binary')
  assert.ok(!spice.url.includes(session.attachToken))
  const rdpUrl = new URL(win.et.graphicsTarget(session, 'rdp', size))
  rdpUrl.searchParams.set('token', 'none')
  const rdp = new win.WebSocket(rdpUrl.toString())
  await Promise.resolve()
  assert.deepEqual(requests.map(r => r.channel.route), ['vnc', 'spice', 'spice', 'rdp'])
  for (const r of requests) {
    assert.deepEqual(r.channel.query, size)
    assert.equal(r.pid, session.pid)
    assert.equal(r.token, session.attachToken)
  }
  assert.deepEqual(requests[1].channel.protocols, ['binary'])
  const native = new win.WebSocket('wss://example.com/some-unrelated-service')
  assert.ok(native instanceof win.WebSocket)
  assert.equal(native.url, 'wss://example.com/some-unrelated-service')
  const sockets = [vnc, spice, display, rdp]
  for (let i = 0; i < sockets.length; i++) {
    const sock = sockets[i]
    const peer = await attach(i)
    const opened = once(sock, 'open')
    peer.postMessage({ type: 'open', protocol: requests[i].channel.protocols[0] })
    await opened
    assert.equal(sock.protocol, requests[i].channel.protocols[0] || '')
    if (i !== 0) sock.binaryType = 'arraybuffer'
    const message = once(sock, 'message')
    const ack = once(peer, 'message')
    peer.postMessage({ type: 'data', data: Uint8Array.of(5, i, 7) })
    const [{ data }] = await message
    assert.deepEqual([...new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data)], [5, i, 7])
    assert.deepEqual(await ack, [{ type: 'ack', bytes: 3 }])
    const close = once(sock, 'close')
    peer.postMessage({ type: 'close', code: 1011, reason: 'Remote connection failed' })
    const [event] = await close
    assert.equal(event.code, 1011)
    assert.equal(event.reason, 'Remote connection failed')
    peer.close()
  }
  assert.equal(requests.length, 4, 'graphics channels never replay a partially consumed frame')
  await win.et.releaseSession(session)
  assert.throws(() => new Socket(spiceUrl), /ended/)
})

test('SFTP, FTP and file transfers bypass the desktop WebSocket worker and route replies by id', async t => {
  const { win, session, requests, attach } = await desktop(null)
  const prevWindow = global.window
  global.window = win
  t.after(() => { global.window = prevWindow })
  const { default: initWs } = await import('../../client/common/ws.ts')
  await assert.rejects(initWs('unknown', 'unexpected'), /Unsupported session channel/)
  await assert.rejects(initWs('sftp', 'missing', 'pid'), /unavailable/)
  for (const [i, type] of ['sftp', 'sftp', 'transfer'].entries()) {
    const id = 'channel-' + i
    const pending = initWs(type, id, 'files', false, undefined, session)
    await Promise.resolve()
    assert.deepEqual(requests[i].channel, {
      route: type, id, protocols: [], query: type === 'transfer' ? { sftpId: 'files' } : {}
    })
    const peer = await attach(i)
    peer.postMessage({ type: 'open' })
    const rpc = await pending
    const sent = once(peer, 'message')
    rpc.s({ action: type === 'transfer' ? 'transfer-new' : 'sftp-new', id, type: i === 1 ? 'ftp' : 'sftp' })
    assert.equal(JSON.parse((await sent)[0].data).id, id)
    const reply = new Promise((resolve, reject) => rpc.once(resolve, 'reply', reject))
    peer.postMessage({ type: 'data', data: JSON.stringify({ id: 'reply', data: 42 }) })
    assert.equal((await reply).data, 42)
    const unanswered = new Promise((resolve, reject) => rpc.once(resolve, 'lost', reject))
    peer.close()
    await assert.rejects(unanswered, /closed/)
  }
  assert.equal(requests.length, 3)
})

test('IronRDP Blob sends preserve order and snapshot subsequent mutable WASM buffers', async () => {
  const { socket, attach } = await desktop('rdp')
  const peer = await attach(0)
  const opened = once(socket, 'open')
  peer.postMessage({ type: 'open' })
  await opened
  const received = []
  const packets = new Promise(resolve => {
    peer.on('message', frame => {
      if (frame.type === 'data') received.push([...new Uint8Array(frame.data)])
      else if (frame.type === 'close') {
        received.push(frame)
        resolve()
      }
    })
  })
  socket.send(new Blob([Uint8Array.of(0x30, 0x81, 0xfa)]))
  const mutable = Uint8Array.of(1, 2)
  socket.send(mutable)
  mutable.fill(9)
  socket.send(new Blob([Uint8Array.of(3)]))
  const closed = once(socket, 'close')
  socket.close(3001, 'finished')
  assert.equal(socket.readyState, WebSocket.CLOSING)
  assert.equal(socket.send('late'), false)
  const [event] = await closed
  assert.equal(event.code, 3001)
  assert.equal(event.reason, 'finished')
  await packets
  assert.deepEqual(received, [[0x30, 0x81, 0xfa], [1, 2], [3], { type: 'close', code: 3001, reason: 'finished' }])
  peer.close()
})
