const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { EventEmitter, once } = require('node:events')
const { tryBind } = require('../../app/lib/free-port')
const { createSignaling, isLanAddress } = require('../../app/lib/remote-signaling')

const { register, createTemporaryPassword, credentials, hostLogin, viewerLogin } = require('../../app/lib/remote-password')
const password = 'local test password'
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
  await host.listen({ record: await register(password) })
  await listening
  return { host, port }
}

test('only an authenticated viewer can exchange SDP, including after a long wait', { timeout: 10000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { host, port } = await invitation(t)
  t.mock.timers.tick(3600000)
  assert.deepEqual(host.messages, ['listening'])
  const viewer = peer(t, port)
  const ready = host.wait('authenticated')
  await viewer.connect(offer, password)
  assert.deepEqual(await ready, { viewer: loopback, sdp: offer })
  const received = viewer.wait('answer')
  host.answer(answer)
  assert.equal(await received, answer)
  const closed = viewer.wait('closed')
  host.close()
  assert.deepEqual(await closed, { messageKey: 'remotePeerDisconnected' })
  assert.deepEqual(viewer.messages, ['answer', 'closed'])
})

test('a wrong password never grants capture or consumes the listener', { timeout: 10000 }, async t => {
  const { host, port } = await invitation(t)
  const viewer = peer(t, port)
  const closed = viewer.wait('closed')
  await viewer.connect(offer, 'a different password')
  assert.deepEqual(await closed, { messageKey: 'remoteAuthenticationFailed' })
  assert.deepEqual(host.messages, ['listening'])
  assert.deepEqual(viewer.messages, ['closed'])
  await assert.rejects(viewer.connect(offer, ''), /password/)
  await assert.rejects(register('short'), /12 to 256/)
})

test('a waiting host reloads after another instance changes the shared password settings', { timeout: 15000 }, async t => {
  let saved = JSON.stringify(await register(password))
  const read = async () => structuredClone(saved)
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === './last-state') return { get: read, read }
    if (name === './safe-storage') return { safeDecrypt: value => value }
    return load.call(this, name, ...args)
  })
  const port = await tryBind(0, loopback)
  const host = peer(t, port)
  const listening = host.wait('listening')
  const temporary = createTemporaryPassword()
  await host.listen(await credentials(temporary))
  await listening
  const replacement = 'replacement password'
  saved = JSON.stringify(await register(replacement))
  const viewer = peer(t, port)
  const result = Promise.race([viewer.wait('closed'), host.wait('authenticated')])
  await viewer.connect(offer, password)
  await result
  assert.deepEqual(host.messages, ['listening', 'closed'])
  const updated = peer(t, port)
  const ready = updated.wait('listening')
  await updated.listen(await credentials(temporary))
  await ready
  const authenticated = updated.wait('authenticated')
  await peer(t, port).connect(offer, replacement)
  assert.equal((await authenticated).sdp, offer)
  saved = { staticRecord: saved }
  const both = await credentials(temporary)
  assert.equal(await both.isCurrent(), true)
  saved = null
  assert.equal(await both.isCurrent(), false)
  const temporaryOnly = await credentials(temporary)
  saved = JSON.stringify(await register(password))
  assert.equal(await temporaryOnly.isCurrent(), false)
})

test('both mode accepts either password and rejects a mismatch on the same listener', { timeout: 15000 }, async t => {
  const record = await register(password)
  const temporary = createTemporaryPassword()
  for (const supplied of [password, temporary.display().password]) {
    const port = await tryBind(0, loopback)
    const host = peer(t, port)
    const listening = host.wait('listening')
    await host.listen({ record, temporary })
    await listening
    const wrong = peer(t, port)
    const rejected = wrong.wait('closed')
    await wrong.connect(offer, 'incorrect password')
    assert.deepEqual(await rejected, { messageKey: 'remoteAuthenticationFailed' })
    assert.deepEqual(host.messages, ['listening'])
    const viewer = peer(t, port)
    const ready = host.wait('authenticated')
    await viewer.connect(offer, supplied)
    assert.deepEqual(await ready, { viewer: loopback, sdp: offer })
    host.close()
  }
})

test('a temporary password lasts 30 minutes and expires even during login', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const temporary = createTemporaryPassword()
  const first = temporary.display()
  const socket = { exportKeyingMaterial: () => Buffer.alloc(32, 1) }
  async function login () {
    const viewer = await viewerLogin(first.password)
    const host = hostLogin(socket, temporary.registration(), viewer.start(false))
    const proof = viewer.finish(socket, host.loginResponse)
    return () => proof.check(host.finish(proof.request))
  }
  const duration = 30 * 60 * 1000
  assert.equal(first.expiresAt, Date.now() + duration)
  assert.doesNotThrow(await login())
  t.mock.timers.tick(duration - 1)
  assert.deepEqual(temporary.display(), first)
  const finish = await login()
  t.mock.timers.tick(1)
  assert.throws(finish, /expired/)
  const second = temporary.display()
  assert.notEqual(second.password, first.password)
  assert.equal(second.expiresAt, Date.now() + duration)
  await assert.rejects(login(), /Authentication failed/)
  assert.notEqual(temporary.display(true).password, second.password)
})

test('both password proofs must match the TLS channel', async () => {
  const record = await register(password)
  assert.equal(JSON.stringify(record).includes(password), false)
  const socket = { exportKeyingMaterial: () => Buffer.alloc(32, 1) }
  const other = { exportKeyingMaterial: () => Buffer.alloc(32, 2) }
  const viewer = await viewerLogin(password)
  const host = hostLogin(socket, record, viewer.start(false))
  const login = viewer.finish(other, host.loginResponse)
  assert.throws(() => host.finish(login.request), /Authentication failed/)
  assert.throws(() => login.check(login.request.viewerProof), /Authentication failed/)
})

test('stopping an unused invitation releases the port exactly once', { timeout: 10000 }, async t => {
  const { host, port } = await invitation(t)
  host.close()
  host.close()
  assert.deepEqual(host.messages, ['listening', 'closed'])
  assert.equal(await tryBind(port, loopback), port)
})

test('connection refusal retries are bounded and stop when the viewer closes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let socket
  const dial = t.mock.method(require('node:tls'), 'connect', () => {
    socket = Object.assign(new EventEmitter(), { setEncoding () {}, setKeepAlive () {}, destroy () {} })
    return socket
  })
  const refuse = () => {
    socket.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))
    socket.emit('close')
  }
  const first = peer(t, 7443)
  await first.connect(offer, password)
  refuse()
  first.close()
  t.mock.timers.tick(4000)
  assert.equal(dial.mock.callCount(), 1)
  const second = peer(t, 7443)
  await second.connect(offer, password)
  for (const delay of [200, 400, 800, 1600]) {
    refuse()
    assert.deepEqual(second.messages, [])
    t.mock.timers.tick(delay)
  }
  refuse()
  assert.deepEqual(second.messages, ['closed'])
  t.mock.timers.tick(4000)
  assert.equal(dial.mock.callCount(), 6)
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
