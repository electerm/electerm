const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { Server } = require('ws')
const { createInternet, endpoint } = require('../../app/lib/remote-internet')
const { parseQuickConnect } = require('../../app/common/parse-quick-connect')

const room = 'ab'.repeat(16)
const offer = 'v=0\r\ns=viewer\r\n'
const answer = 'v=0\r\ns=host\r\n'

test('Internet URLs require a one-use room and cannot carry credentials or options', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.js')
  const client = await import('../../client/common/parse-quick-connect.js')
  const url = 'electerm-remote://remote.example.org:443/join/' + room
  const opts = { type: 'electerm-remote', host: 'remote.example.org', port: 443, remoteRoom: room }
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    assert.deepEqual(parse(url), opts)
    assert.equal(stringifyQuickConnect({ ...opts, password: 'private' }), url)
    for (const invalid of [url + '?opts={}', url.slice(0, -1), url.replace('443', '0'),
      url.replace('443', '90000'), url.replace('//', '//:secret@')]) assert.equal(parse(invalid), null)
  }
  assert.deepEqual(endpoint('official'), { host: 'remote.electerm.org', port: 443 })
  assert.deepEqual(endpoint('127.0.0.1:8787'), { host: '127.0.0.1', port: 8787 })
  for (const name of ['user@server', 'test:0', 'test:99999', 'ws://test', 'test/path']) assert.throws(() => endpoint(name))
})

// Exercise the actual WSS payload protocol with an untrusted loopback forwarder.
// The fixture does not import the separate server repository or touch Electron storage.
async function setup (t, approve) {
  const wss = new Server({ host: '127.0.0.1', port: 0, path: '/v1' })
  await once(wss, 'listening')
  const server = '127.0.0.1:' + wss.address().port
  const messages = []
  const peers = []
  const clients = []
  const iceServers = [{ urls: ['stun:stun.example.org:3478'] }]
  wss.on('connection', ws => {
    const index = peers.push(ws) - 1
    ws.on('message', data => {
      messages.push(data.toString())
      if (Buffer.isBuffer(data)) return peers[1 - index].send(data)
      const { type } = JSON.parse(data)
      if (type === 'host') ws.send(JSON.stringify({ type: 'waiting', room, seconds: 300 }))
      if (type === 'join') {
        for (const peer of peers) peer.send(JSON.stringify({ type: 'paired', seconds: 300, iceServers }))
      }
      if (type === 'active') {
        ws.active = true
        if (peers.every(p => p.active)) {
          for (const peer of peers) peer.send(JSON.stringify({ type: 'started' }))
        }
      }
    })
    ws.on('close', () => peers[1 - index]?.close(4410))
  })
  function client () {
    const events = new EventEmitter()
    const link = createInternet(server, (name, value) => events.emit(name, value), approve)
    clients.push(link)
    return { ...link, wait: name => once(events, name).then(([value]) => value) }
  }
  t.after(() => {
    clients.forEach(c => c.close())
    peers.forEach(p => p.terminate())
    wss.close()
  })
  const host = client()
  const invitation = host.wait('invitation')
  await host.listen()
  const { link, password } = await invitation
  assert.equal(parseQuickConnect(link).remoteRoom, room)
  return { host, viewer: client(), password, messages, peers, iceServers }
}

test('authentication, approval, SDP, ICE, lease and expiry span two WebSockets', { timeout: 15000 }, async t => {
  const approve = t.mock.fn(async () => true)
  const { host, viewer, password, messages, peers, iceServers } = await setup(t, approve)
  const ready = viewer.wait('offerNeeded')
  await viewer.connect(room, password)
  assert.deepEqual(await ready, iceServers)
  assert.equal(approve.mock.callCount(), 1)
  const incoming = host.wait('authenticated')
  const ice = host.wait('candidate')
  viewer.offer(offer)
  viewer.candidate({ candidate: 'candidate:test' })
  assert.equal((await incoming).sdp, offer)
  assert.deepEqual(await ice, { candidate: 'candidate:test' })
  const received = viewer.wait('answer')
  host.answer(answer)
  assert.equal(await received, answer)
  const lease = viewer.wait('lease')
  host.active()
  viewer.active()
  assert.equal(await lease, 300)
  for (const secret of [password, 's=viewer', 's=host', 'candidate:test']) {
    assert.ok(!messages.join('').includes(secret))
  }
  const closed = host.wait('closed')
  peers[0].close(4401)
  assert.match(await closed, /time limit/)
})

test('wrong password cannot trigger approval', { timeout: 15000 }, async t => {
  const approve = t.mock.fn(async () => true)
  const { host, viewer } = await setup(t, approve)
  const closed = host.wait('closed')
  await viewer.connect(room, 'incorrect test password')
  assert.equal((await closed).messageKey, 'remoteAuthenticationFailed')
  assert.equal(approve.mock.callCount(), 0)
})

test('declining a verified viewer stops before negotiation', { timeout: 15000 }, async t => {
  const { host, viewer, password } = await setup(t, async () => false)
  const closed = host.wait('closed')
  await viewer.connect(room, password)
  assert.match(await closed, /declined/)
})

test('full pool suggests a custom server', { timeout: 15000 }, async t => {
  const { host, peers } = await setup(t, async () => false)
  const closed = host.wait('closed')
  peers[0].close(4429)
  assert.match(await closed, /deploy a custom server/)
})
