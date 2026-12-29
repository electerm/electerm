process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const { EventEmitter, once } = require('node:events')
const assert = require('node:assert/strict')
const { startProxy, connected } = require('../common/connect-proxy')
const vnc = require('../../app/server/session-vnc')
const rdp = require('../../app/server/session-rdp')

function display () {
  return Object.assign(new EventEmitter(), {
    readyState: 1,
    send (data) { this.emit('frame', data) },
    close () { this.readyState = 3 }
  })
}

test('VNC uses the established tunnel for both the check and the session', { timeout: 5000 }, async t => {
  const requests = []
  const greeting = 'RFB 003.008\n'
  const proxy = await startProxy(t, (request, socket) => {
    requests.push(request.url)
    socket.write(connected + greeting)
    socket.once('data', data => socket.write(data))
  })
  const options = { proxy, host: 'vnc.invalid', port: 5901 }
  assert.equal(await vnc.test(options), true)
  const ws = display()
  const session = await vnc.session(options, ws)
  t.after(() => session.kill())
  const frame = once(ws, 'frame')
  await session.start()
  assert.equal((await frame)[0].toString(), greeting)
  ws.emit('message', Buffer.from('reply'))
  assert.equal((await once(ws, 'frame'))[0].toString(), 'reply')
  assert.deepEqual(requests, ['vnc.invalid:5901', 'vnc.invalid:5901'])
})

test('VNC releases the tunnel if the display closes during CONNECT', { timeout: 5000 }, async t => {
  const ws = display()
  let ended
  const proxy = await startProxy(t, (request, socket) => {
    ws.close()
    ended = once(socket, 'end')
    socket.resume()
    socket.write(connected)
  })
  const session = await vnc.session({ proxy, host: 'vnc.invalid', port: 5901 }, ws)
  await session.start()
  await ended
  assert.equal(session.channel, undefined)
})

test('a proxy refusal fails both RDP and VNC connection checks', { timeout: 5000 }, async t => {
  const proxy = await startProxy(t, (request, socket) => {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  for (const transport of [rdp, vnc]) {
    assert.equal(await transport.test({ proxy, host: 'desktop.invalid', port: 3389 }), false)
  }
})

test('a desktop SSH jump inherits the CONNECT deadline', { timeout: 5000 }, async t => {
  const { createHopProxy } = require('../../app/server/session-hop')
  const proxy = await startProxy(t, (request, socket) => {
    const fallback = setTimeout(() => socket.destroy(), 1000)
    socket.on('close', () => clearTimeout(fallback))
  })
  const hop = { host: 'jump.invalid', port: 22, username: 'test', useSshAgent: false }
  await assert.rejects(createHopProxy({
    proxy, readyTimeout: 100, connectionHoppings: [hop]
  }), /Proxy CONNECT timed out/)
})
