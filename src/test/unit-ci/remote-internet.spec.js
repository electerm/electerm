const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { Server } = require('ws')
const Module = require('node:module')
const { createHash } = require('node:crypto')
const passwords = require('../../app/lib/remote-password')
const { createInternet, endpoint, limitReason, staticLink } = require('../../app/lib/remote-internet')
const { parseQuickConnect } = require('../../app/common/parse-quick-connect')

const room = 'ab'.repeat(16)
const offer = 'v=0\r\ns=viewer\r\n'
const answer = 'v=0\r\ns=host\r\n'

test('Internet URLs cannot carry credentials or options', async () => {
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

test('custom servers and Internet links keep the same host in the WebSocket URL', async () => {
  const client = await import('../../client/common/parse-quick-connect.js')
  for (const parser of [require('../../app/common/parse-quick-connect'), client]) {
    for (const host of ['256.1.1.1', '192.168.010.1', '127.1', '0x7f000001']) {
      assert.equal(parser.parseRemoteServer(host), null)
      const prefix = 'electerm-remote://' + host + ':443/'
      assert.equal(parser.parseQuickConnect(prefix + 'host/' + room.repeat(2)), null)
      assert.equal(parser.parseQuickConnect(prefix + 'join/' + room), null)
    }
    for (const host of ['192.168.10.1', 'Remote.Example.org', '127.0.0.1']) {
      assert.deepEqual(parser.parseRemoteServer(host + ':8443'), { host: host.toLowerCase(), port: 8443 })
    }
  }
})

// Exercise the actual WSS payload protocol with an untrusted loopback forwarder.
// The fixture does not import the separate server repository or touch Electron storage.
async function setup (t, auth) {
  let assigned = room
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
      const { type, key } = JSON.parse(data)
      if (type === 'host-static') assigned = createHash('sha256').update(key).digest('hex')
      if (type === 'host-static' || type === 'host') ws.send(JSON.stringify({ type: 'waiting', room: assigned, seconds: 300 }))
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
    const link = createInternet(server, (name, value) => events.emit(name, value))
    clients.push(link)
    return { ...link, events, wait: name => once(events, name).then(([value]) => value) }
  }
  t.after(() => {
    clients.forEach(c => c.close())
    peers.forEach(p => p.terminate())
    wss.close()
  })
  const host = client()
  const invitation = host.wait('invitation')
  await host.listen(auth)
  const { link, password, mode } = await invitation
  assert.equal(parseQuickConnect(link).remoteRoom, assigned)
  return { host, viewer: client(), password, messages, peers, iceServers, link, mode, assigned, server }
}

test('a one-time password starts SDP and ICE automatically and the session expires', { timeout: 15000 }, async t => {
  const { host, viewer, password, messages, peers, iceServers } = await setup(t)
  const ready = viewer.wait('offerNeeded')
  await viewer.connect(room, password)
  assert.deepEqual(await ready, iceServers)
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
  assert.deepEqual(await closed, { limit: 'expired', amount: 300 })
})

test('a wrong password stops before WebRTC negotiation or capture', { timeout: 15000 }, async t => {
  const { host, viewer } = await setup(t)
  const negotiate = t.mock.fn()
  viewer.events.on('offerNeeded', negotiate)
  host.events.on('authenticated', negotiate)
  const closed = host.wait('closed')
  const viewerClosed = viewer.wait('closed')
  await viewer.connect(room, 'incorrect test password')
  assert.equal((await closed).messageKey, 'remoteAuthenticationFailed')
  await viewerClosed
  assert.equal(negotiate.mock.callCount(), 0)
})

test('legacy full pool selects the concurrent session notice', { timeout: 15000 }, async t => {
  const { host, peers } = await setup(t)
  const closed = host.wait('closed')
  peers[0].close(4429)
  assert.equal((await closed).limit, 'sessions')
})

test('broker limits use known notices and bounded values, never an arbitrary reason', () => {
  for (const [code, key, n] of [
    [4420, 'daily', 20], [4429, 'sessions', 10], [4429, 'waiting', 100],
    [4408, 'invitation', 600], [4408, 'setup', 60], [4401, 'expired', 300],
    [4400, 'bytes', 512], [4400, 'frames', 512], [4400, 'buffer', 256]
  ]) {
    assert.deepEqual(limitReason(code, Buffer.from(key + ':' + n)), { limit: key, amount: n })
  }
  assert.equal(limitReason(4400, 'invalid'), undefined)
  assert.equal(limitReason(4404, 'daily:20'), undefined)
  assert.equal(limitReason(4420, 'daily:20 https://untrusted.invalid').amount, undefined)
  assert.equal(limitReason(4503, 'meter').limit, 'meter')
})

test('a daily quota reached during an invitation reaches the host', async t => {
  const { host, peers } = await setup(t)
  const closed = host.wait('closed')
  peers[0].close(4420, 'daily:20')
  assert.deepEqual(await closed, { limit: 'daily', amount: 20 })
})

test('limit notices stay in English and use the localized deployment link', async t => {
  const { renderToStaticMarkup } = require('react-dom/server')
  const { limitNotice } = await import('../../client/components/electerm-remote/limits.js')
  t.after(() => { delete global.window })
  const messages = new Map()
  for (const language of ['en_us', 'zh_cn', 'de_de']) {
    const { lang } = require('@electerm/electerm-locales/cjs/' + language)
    global.window = { translate: key => lang[key] }
    const seen = new Set()
    for (const limit of ['expired', 'sessions', 'daily', 'connections', 'waiting', 'setup', 'invitation',
      'hello', 'timeout', 'bytes', 'buffer', 'frames', 'limit', 'size', 'ipConnections', 'rate',
      'allocations', 'relayCapacity', 'bandwidth', 'meter']) {
      const html = renderToStaticMarkup(limitNotice({ limit, amount: 20 }))
      assert.ok(html.includes('href="https://github.com/electerm/electerm-remote-server"'))
      assert.ok(html.includes('>' + lang.remoteDeployServer + '</a>'))
      const text = html.split('<a ')[0]
      if (language === 'en_us') messages.set(limit, text)
      assert.equal(text, messages.get(limit))
      if (limit === 'daily') assert.match(text, /Daily server traffic limit \(20 GB\) reached. Resets at 00:00 UTC./)
      assert.ok(!seen.has(html))
      seen.add(html)
    }
  }
})

test('relay bandwidth warning does not interrupt encrypted signaling', { timeout: 15000 }, async t => {
  const { viewer, password, peers, host } = await setup(t)
  const ready = viewer.wait('offerNeeded')
  await viewer.connect(room, password)
  await ready
  const warning = viewer.wait('notice')
  peers[1].send(JSON.stringify({ type: 'notice', limit: 'bandwidth', amount: 10 }))
  assert.deepEqual(await warning, { limit: 'bandwidth', amount: 10 })
  const incoming = host.wait('authenticated')
  viewer.offer(offer)
  assert.equal((await incoming).sdp, offer)
})

test('HTTP 429 distinguishes IP concurrency from request rate', async t => {
  const http = require('node:http')
  let header = 'connections:24'
  const server = http.createServer((req, res) => res.writeHead(429, { 'X-Electerm-Limit': header }).end())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  for (const [limit, amount] of [['ipConnections', 24], ['rate', 60]]) {
    const events = new EventEmitter()
    const client = createInternet('127.0.0.1:' + server.address().port, (...args) => events.emit(...args))
    const closed = once(events, 'closed')
    await client.connect(room, 'a temporary password')
    assert.deepEqual((await closed)[0], { limit, amount })
    header = 'rate:60'
  }
})

function mockProfile (t) {
  const profile = new Map()
  const state = {
    get: key => profile.get(key),
    read: key => profile.get(key),
    set: (key, value) => profile.set(key, value),
    clear: key => profile.delete(key)
  }
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === './last-state') return state
    if (name === './safe-storage') return { safeEncrypt: s => 'mock:' + s, safeDecrypt: s => s.slice(5) }
    return load.call(this, name, ...args)
  })
}

test('static links are scoped to the normalized server and retired on deletion', async t => {
  mockProfile(t)
  await passwords.setPassword({ password: 'first static password' })
  const [a, b] = await Promise.all([staticLink('official'), staticLink('Remote.Electerm.org:443')])
  assert.equal(a, b)
  assert.notEqual(parseQuickConnect(a).remoteRoom, parseQuickConnect(await staticLink('other.example')).remoteRoom)
  await passwords.setPassword({ password: 'another static password' })
  assert.equal(await staticLink('official'), a)
  await passwords.setPassword({ password: null })
  await passwords.setPassword({ password: 'another static password' })
  assert.notEqual(await staticLink('official'), a)
})

test('static bookmarks round trip and reject temporary or malformed links', async () => {
  const { remoteFormValues, staticEndpoint } = await import('../../client/components/electerm-remote/bookmark.js')
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.js')
  const url = 'electerm-remote://example.org:8443/host/' + room.repeat(2)
  const values = remoteFormValues({ host: url, password: 'private', port: 7443 })
  assert.deepEqual(values, { ...parseQuickConnect(url), password: 'private' })
  assert.equal(stringifyQuickConnect(values), url)
  assert.equal(remoteFormValues({ ...values, host: '127.0.0.1' }).remoteRoom, '')
  for (const bad of [url.slice(0, -1), url + '?opts={}', url.replace('//', '//:secret@'), url.replace('/host/', '/join/').slice(0, -32)]) {
    assert.ok(!staticEndpoint(bad))
    assert.equal(stringifyQuickConnect(remoteFormValues({ ...values, host: bad })), '')
  }
})

for (const mode of ['static', 'both', 'both temporary']) {
  test('a reusable link connects automatically with ' + mode + ' password', { timeout: 15000 }, async t => {
    mockProfile(t)
    const secret = 'example static password'
    await passwords.setPassword({ password: secret, allowTemporary: mode !== 'static' })
    const auth = await passwords.credentials(passwords.createTemporaryPassword())
    const { host, viewer, assigned, password, messages, link, server, mode: actual } = await setup(t, auth)
    assert.equal(link, await staticLink(server))
    assert.equal(actual, mode.split(' ')[0])
    assert.equal(!!password, mode !== 'static')
    assert.ok(!link.includes(JSON.parse(messages[0]).key))
    const ready = viewer.wait('offerNeeded')
    await viewer.connect(assigned, mode === 'both temporary' ? password : secret)
    await ready
    const incoming = host.wait('authenticated')
    viewer.offer(offer)
    assert.equal((await incoming).sdp, offer)
    assert.ok(!messages.join('').includes(secret))
  })
}

test('replacing the static password during authentication cancels login', { timeout: 15000 }, async t => {
  mockProfile(t)
  const password = 'example static password'
  await passwords.setPassword({ password })
  const auth = await passwords.credentials(passwords.createTemporaryPassword())
  // Simulate another instance changing the password after the initial read.
  const isCurrent = auth.isCurrent
  auth.isCurrent = async () => {
    const valid = await isCurrent()
    if (valid) await passwords.setPassword({ password: 'changed static password' })
    return valid
  }
  const { host, viewer, assigned } = await setup(t, auth)
  const closed = host.wait('closed')
  await viewer.connect(assigned, password)
  assert.match(await closed, /settings changed/)
})
