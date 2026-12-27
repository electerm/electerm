const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { tryBind } = require('../../app/lib/free-port')
const { createSignaling, isLanAddress } = require('../../app/lib/remote-signaling')

const loopback = '127.0.0.1'
const offer = 'v=0\r\ns=offer\r\n'
const answer = 'v=0\r\ns=answer\r\n'

function peer (t, port) {
  const events = new EventEmitter()
  const messages = []
  const api = createSignaling(loopback, port, (type, value) => {
    messages.push(type)
    events.emit(type, value)
  })
  t.after(() => api.close())
  const wait = type => once(events, type).then(([value]) => value)
  return { ...api, messages, wait }
}

async function invitation (t) {
  const port = await tryBind(0, loopback)
  const host = peer(t, port)
  const listening = host.wait('listening')
  await host.listen()
  await listening
  return { host, port }
}

async function pair (t) {
  const { host, port } = await invitation(t)
  const viewer = peer(t, port)
  const ready = Promise.all([host.wait('request'), viewer.wait('code')])
  viewer.connect(offer)
  const [address, code] = await ready
  assert.equal(address, loopback)
  assert.match(code, /^\d{8}$/)
  assert.deepEqual(host.messages, ['listening', 'request'])
  assert.deepEqual(viewer.messages, ['code'])
  return { host, viewer, port, code }
}

test('loopback TLS exchanges SDP after approval, then stops when the host disconnects', { timeout: 10000 }, async t => {
  const { host, viewer, code } = await pair(t)
  assert.equal(host.approve(code), offer)
  const received = viewer.wait('answer')
  host.answer(answer)
  assert.equal(await received, answer)
  const closed = viewer.wait('closed')
  host.close()
  await closed
  assert.deepEqual(viewer.messages, ['code', 'answer', 'closed'])
})

test('a mismatched code ends the invitation without an answer or retry', { timeout: 10000 }, async t => {
  const { host, viewer, code, port } = await pair(t)
  const closed = viewer.wait('closed')
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
  assert.equal(host.approve(wrong), undefined)
  await closed
  assert.equal(host.approve(code), undefined)
  assert.deepEqual(host.messages, ['listening', 'request', 'closed'])
  assert.deepEqual(viewer.messages, ['code', 'closed'])
  assert.equal(await tryBind(port, loopback), port)
})

test('listening and waiting for local approval have no expiry', { timeout: 10000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { host, port } = await invitation(t)
  t.mock.timers.tick(3600000)
  assert.deepEqual(host.messages, ['listening'])
  const viewer = peer(t, port)
  const ready = Promise.all([host.wait('request'), viewer.wait('code')])
  viewer.connect(offer)
  const [, code] = await ready
  t.mock.timers.tick(3600000)
  assert.deepEqual(viewer.messages, ['code'])
  assert.equal(host.approve(code), offer)
})

test('stopping an unused invitation releases the port exactly once', { timeout: 10000 }, async t => {
  const { host, port } = await invitation(t)
  host.close()
  host.close()
  assert.deepEqual(host.messages, ['listening', 'closed'])
  assert.equal(await tryBind(port, loopback), port)
})

test('bookmark validation and signaling agree on private IPv4 and loopback addresses', async () => {
  const client = await import('../../client/components/electerm-remote/lan.js')
  const valid = [loopback, '10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.5']
  const invalid = [
    '0.0.0.0', '172.15.0.1', '172.32.0.1', '192.169.0.1', '203.0.113.2', '::1',
    'localhost', '10.1.2', '10.1.2.256', '10.01.2.3', '10.1.2.3:7443', null, [loopback]
  ]
  for (const address of [...valid, ...invalid]) {
    assert.equal(isLanAddress(address), valid.includes(address), JSON.stringify(address))
    assert.equal(client.isLanAddress(address), isLanAddress(address), JSON.stringify(address))
  }
  for (const port of [0, 65536, 1.5, '7443']) assert.throws(() => createSignaling(loopback, port))
})
