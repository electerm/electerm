process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const { handshake } = require('../../app/server/session-ssh/handshake')
const { InteractivePrompts, credentialPrompt } = require('../../app/server/session-ssh/prompts')
const { Client, utils, NegotiationError } = require('@electerm/ssh2')
const { testTerm } = require('../../app/server/session-api')

// Drive ssh2's event order directly: a real TCP connection cannot guarantee
// that the close falls between a known_hosts read and the ensuing prompt.
function startHandshake (ask) {
  const aborted = []
  const session = {
    initOptions: {},
    prompts: { ask, abort: conn => aborted.push(conn) }
  }
  const conn = new EventEmitter()
  let options
  conn.connect = opts => { options = opts }
  const ready = handshake(session, conn, {}, { host: 'fixture.invalid' }, {})
  return { aborted, conn, options, ready }
}

test('the initial handshake preserves the logger and stops collecting offers on success', async t => {
  const { conn, ready } = startHandshake(assert.fail)
  const debug = t.mock.fn()
  conn._protocol = { _debug: debug }
  conn.emit('connect')
  const trace = 'Handshake: (remote) C->S cipher: aes128-cbc'
  conn._protocol._debug(trace)
  assert.deepEqual(debug.mock.calls[0].arguments, [trace])
  conn.emit('handshake')
  assert.equal(conn._protocol._debug, debug)
  conn.emit('ready')
  await ready
})

test('malformed remote offers cannot leak into an error or reuse the previous category', async () => {
  const { conn, ready } = startHandshake(assert.fail)
  conn._protocol = {}
  conn.emit('connect')
  conn._protocol._debug?.('Handshake: (remote) Host key format: ssh-rsa')
  conn._protocol._debug?.('Handshake: (remote) C->S cipher: <invalid>')
  const error = new Error('Handshake failed: no matching C->S cipher')
  if (NegotiationError) error.remoteAlgorithms = ['<invalid>']
  error.level = 'handshake'
  conn.emit('error', error)
  await assert.rejects(ready, error)
  assert.equal(error.serverAlgorithms, undefined)
})

test('structured peer offers preserve padded GSSAPI names and exclude unsafe text', async () => {
  const { conn, ready } = startHandshake(assert.fail)
  const name = 'gss-group1-sha1-toWM5Slw5Ew8Mqkay+al2g=='
  const error = new Error('Handshake failed: no matching key exchange algorithm')
  error.level = 'handshake'
  error.remoteAlgorithms = [name, '<invalid>', 'diffie-hellman-group14-sha1']
  conn.emit('error', error)
  await assert.rejects(ready, error)
  assert.equal(error.serverAlgorithms, name + ',diffie-hellman-group14-sha1')
})

test('long peer offers are truncated between complete algorithm names', async () => {
  const { conn, ready } = startHandshake(assert.fail)
  const error = new Error('Handshake failed: no matching key exchange algorithm')
  error.level = 'handshake'
  error.remoteAlgorithms = Array.from({ length: 80 }, (_, i) => 'algorithm-' + i + '@example.org')
  conn.emit('error', error)
  await assert.rejects(ready, error)
  const names = error.serverAlgorithms.split(',')
  assert.ok(error.serverAlgorithms.length <= 1024)
  assert.equal(names.pop(), '...')
  assert.ok(names.length > 0)
  assert.deepEqual(names, error.remoteAlgorithms.slice(0, names.length))
})

test('bookmark tests preserve the mismatch even when the offer cannot be shown', async t => {
  const message = 'Handshake failed: no matching C->S cipher'
  t.mock.method(Client.prototype, 'connect', function () {
    const error = new Error(message)
    error.level = 'handshake'
    error.remoteAlgorithms = ['<invalid>']
    this.emit('error', error)
  })
  const bookmark = { host: 'fixture.invalid', username: 'user', useSshAgent: false }
  await assert.rejects(testTerm(bookmark), { message })
  await assert.rejects(testTerm({ ...bookmark, cipher: ['not-a-cipher'] }), /No supported SSH cipher/)
})

test('a clean close before ready rejects even when no prompt is outstanding', async () => {
  const { conn, ready, aborted } = startHandshake(assert.fail)
  conn.emit('close')
  await assert.rejects(ready, /closed before it was ready/)
  assert.deepEqual(aborted, [conn])
})

test('a host-key lookup finishing after close cannot open a stale trust prompt', async t => {
  t.mock.method(fs.promises, 'readFile', async () => '')
  const ask = t.mock.fn(async () => [])
  const { conn, options, ready } = startHandshake(ask)
  const key = utils.parseKey(utils.generateKeyPairSync('ed25519').private).getPublicSSH()
  const verified = new Promise(resolve => options.hostVerifier(key, resolve))
  conn.emit('close')
  await assert.rejects(ready, /closed before it was ready/)
  assert.equal(await verified, false)
  assert.equal(ask.mock.callCount(), 0)
})

test('a late keyboard-interactive reply cannot answer on a closed transport', async t => {
  let answer
  const { conn, ready } = startHandshake(() => new Promise(resolve => { answer = resolve }))
  const finish = t.mock.fn()
  conn.emit('keyboard-interactive', 'MFA', '', '', [{ prompt: 'OTP:', echo: false }], finish)
  conn.emit('close')
  answer(['123456'])
  await assert.rejects(ready, /closed before it was ready/)
  assert.equal(finish.mock.callCount(), 0)
})

test('only closing the connection that owns an open prompt stops further retries', async t => {
  const ws = { s: t.mock.fn(), once: () => {} }
  const session = { initOptions: {}, ws }
  session.prompts = new InteractivePrompts(session)
  const upstream = new EventEmitter()
  upstream.connect = () => {}
  const ready = handshake(session, upstream, {}, { host: 'jump.invalid' }, {})
  upstream.emit('ready')
  await ready

  const answer = session.prompts.ask(credentialPrompt('destination password', 'password'), null, upstream)
  session.prompts.abort(new EventEmitter(), new Error('previous attempt closed'))
  assert.equal(session.prompts.aborted, false)
  assert.equal(ws.s.mock.callCount(), 1)

  upstream.emit('close')
  await assert.rejects(answer, { message: 'SSH connection closed' })
  assert.equal(session.prompts.aborted, true)
  assert.equal(ws.s.mock.calls[1].arguments[0].action, 'session-interactive-close')
})
