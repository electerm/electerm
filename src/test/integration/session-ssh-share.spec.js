process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const WebSocket = require('ws')
const { startTestSshServer, stopTestSshServer, ensureKnownHostsEntry } = require('./lib/ssh-test-server')
const { waitFor } = require('./lib/ssh-session-harness')
const { terminal, terminals, cleanupTerminals } = require('../../app/server/session-process')

test('new SSH tabs have independent shells on one authenticated transport', { timeout: 30000 }, async t => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'electerm-share-'))
  // Node forks lack Electron's unpatched fs builtin. The worker loads it for
  // file transfers even when this test only attaches terminal sockets.
  writeFileSync(path.join(home, 'original-fs.js'), "module.exports = require('node:fs')")
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, NODE_PATH: home, electermHost: '127.0.0.1', tokenElecterm: randomUUID()
  })

  let challenges = 0
  const server = await startTestSshServer({
    port: 0,
    authenticate (ctx) {
      if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
      challenges++
      ctx.prompt([{ prompt: 'Verification code: ', echo: false }], answers => {
        if (answers[0] === 'test-code') ctx.accept()
        else ctx.reject()
      })
    }
  })
  t.after(async () => {
    cleanupTerminals()
    await stopTestSshServer(server)
    rmSync(home, { recursive: true, force: true })
  })
  const port = server.address().port
  ensureKnownHostsEntry(port)
  const peer = { s () {}, once () { throw new Error('Unexpected prompt') } }
  const options = { type: 'ssh', host: '127.0.0.1', port, username: 'tester', cols: 80, rows: 24 }
  const open = (uid, extra) => terminal({ ...options, uid, ...extra }, peer, randomUUID())
  const original = await open('first', { isMFA: true, interactiveValues: 'test-code' })
  const share = session => ({ shareFrom: { pid: session.pid, token: session.shareToken } })
  const connect = async session => {
    const socket = new WebSocket(`ws://127.0.0.1:${session.port}/terminals/${session.pid}?token=${process.env.tokenElecterm}`)
    const output = []
    socket.on('message', data => output.push(data.toString()))
    await once(socket, 'open')
    return { socket, output }
  }
  const first = await connect(original)
  const sibling = await open('second', share(original))
  const second = await connect(sibling)
  assert.equal(sibling.port, original.port)
  assert.equal(challenges, 1)
  await assert.rejects(open('invalid', { shareFrom: { pid: 'first', token: 'invalid' } }), /unavailable/)
  await assert.rejects(terminal({ ...options, uid: 'other', ...share(original) }, { ...peer }, randomUUID()), /unavailable/)
  // Simulate a server that has reached MaxSessions. Neither existing shell
  // should be released and the application must not retry with a fresh login.
  const [client] = server._clients
  const [acceptSession] = client.listeners('session')
  client.removeListener('session', acceptSession)
  client.once('session', (accept, reject) => reject())
  await assert.rejects(open('refused', share(sibling)))
  client.on('session', acceptSession)
  second.socket.send('echo independent-output\n')
  await waitFor(() => second.output.join('').includes('independent-output'))
  assert.ok(!first.output.join('').includes('independent-output'))

  first.socket.close()
  await waitFor(() => !terminals('first'))
  await assert.rejects(open('stale', share(original)), /unavailable/)
  const third = await connect(await open('third', share(sibling)))
  third.socket.close()
  await waitFor(() => !terminals('third'))
  second.socket.send('echo still-connected\n')
  await waitFor(() => second.output.join('').includes('still-connected'))
  assert.equal(challenges, 1)
  second.socket.close()
  await waitFor(() => server._clients.size === 0)
})
