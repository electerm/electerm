const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')

async function desktop () {
  const { installSshTerminalPort } = await import('../../client/entry/ssh-terminal-port.js')
  const win = new EventTarget()
  const requests = []
  Object.assign(win, {
    et: {},
    crypto: globalThis.crypto,
    location: { origin: 'http://127.0.0.1:5570' },
    api: {
      requestTerminalPort: (pid, token, requestId) => new Promise((resolve, reject) => {
        requests.push({ pid, token, requestId, resolve, reject })
      })
    }
  })
  installSshTerminalPort(win)
  function deliver (request, port, props) {
    const event = Object.assign(new Event('message'), {
      source: win,
      origin: win.location.origin,
      data: { type: 'electerm-terminal-port', requestId: request.requestId },
      ports: [port],
      ...props
    })
    win.dispatchEvent(event)
  }
  const socket = win.et.openSshTerminalSocket('pid', 'token')
  async function attach (index) {
    const { port1, port2 } = new MessageChannel()
    const opened = once(port2, 'message')
    deliver(requests[index], port1)
    assert.deepEqual(await opened, [{ type: 'open' }])
    requests[index].resolve()
    return port2
  }
  return { socket, requests, deliver, attach }
}

test('only desktop interactive SSH negotiates a port and web keeps the host URL', async t => {
  const { configureTerminalTransport, openTerminalSocket } = await import('../../client/components/terminal/terminal-transport.js')
  const openSshTerminalSocket = t.mock.fn(() => 'ipc')
  const host = { openSshTerminalSocket }
  for (const termType of ['telnet', 'serial', 'local', 'rdp', 'vnc', 'ftp', 'spice', 'web']) {
    const opts = { host: 'server', termType, terminalTransport: 'messagePort' }
    assert.equal(configureTerminalTransport(opts, host), undefined)
    assert.equal(opts.terminalTransport, undefined)
  }
  for (const opts of [{ termType: 'local' }, { host: 'server', enableSsh: false }]) {
    assert.equal(configureTerminalTransport(opts, host), undefined)
  }
  for (const termType of ['ssh', undefined]) {
    const opts = { host: 'server', termType }
    assert.equal(configureTerminalTransport(opts, host), openSshTerminalSocket)
    assert.equal(opts.terminalTransport, 'messagePort')
  }
  const webOpts = { host: 'server', termType: 'ssh', terminalTransport: 'messagePort' }
  assert.equal(configureTerminalTransport(webOpts, {}), undefined)
  assert.equal(webOpts.terminalTransport, undefined)
  const session = { port: 99, pid: 'pid', attachToken: 'token' }
  const getUrl = t.mock.fn(port => 'wss://host.example/base/terminals/tab?port=' + port)
  assert.equal(openTerminalSocket(session, openSshTerminalSocket, getUrl), 'ipc')
  assert.deepEqual(openSshTerminalSocket.mock.calls[0].arguments, ['pid', 'token'])
  assert.equal(getUrl.mock.callCount(), 0)
  const url = 'wss://host.example/base/terminals/tab?port=99'
  t.mock.method(globalThis, 'WebSocket', function (url) { return { url } })
  assert.equal(openTerminalSocket(session, undefined, getUrl).url, url)
  assert.equal(openTerminalSocket({ port: 99 }, openSshTerminalSocket, getUrl).url, url)
})

test('the scoped handshake opens asynchronously and preserves ordered text and bytes', async () => {
  const { socket, requests, deliver, attach } = await desktop()
  const request = requests[0]
  assert.equal(request.pid, 'pid')
  assert.equal(request.token, 'token')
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

test('a dropped port reattaches the same socket and discards input typed in the gap', async () => {
  const { socket, requests, attach } = await desktop()
  let opens = 0
  socket.onopen = () => { opens++ }
  const first = await attach(0)
  const opened = once(socket, 'open')
  first.postMessage({ type: 'open' })
  await opened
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
  socket.send('after resume')
  assert.deepEqual(await input, [{ type: 'data', data: 'after resume' }])
  // A second failure in the same recovery window must not spin.
  const ended = new Promise(resolve => { socket.onclose = resolve })
  second.close()
  assert.equal((await ended).code, 1006)
  assert.equal(requests.length, 2)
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
