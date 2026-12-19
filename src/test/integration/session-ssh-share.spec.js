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
  const liveShells = new Set()
  const server = await startTestSshServer({
    port: 0,
    onShell (channel) {
      liveShells.add(channel)
      channel.once('close', () => liveShells.delete(channel))
    },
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
  const pageOwner = randomUUID()
  let peer = { s () {}, once () { throw new Error('Unexpected prompt') } }
  const options = { type: 'ssh', host: '127.0.0.1', port, username: 'tester', cols: 80, rows: 24 }
  const open = (uid, extra) => terminal({ ...options, uid, ...extra }, peer, randomUUID(), pageOwner)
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
  // A page can replace its control socket while its terminal socket stays live.
  peer = { ...peer }
  const sibling = await open('second', share(original))
  const second = await connect(sibling)
  assert.equal(sibling.port, original.port)
  assert.equal(challenges, 1)
  await assert.rejects(open('invalid', { shareFrom: { pid: 'first', token: 'invalid' } }), /unavailable/)
  await assert.rejects(terminal({ ...options, uid: 'other', ...share(original) }, { ...peer }, randomUUID()), /unavailable/)
  const resumedMessages = []
  const resumedPeer = { ...peer, s (message) { resumedMessages.push(message) } }
  const tunnels = await terminals('second').manageTunnel({
    command: 'add', tunnel: { sshTunnel: 'invalid' }
  }, randomUUID(), resumedPeer, pageOwner)
  assert.ok(resumedMessages.some(message => message.tabId === 'first' &&
    message.update?.sshTunnelResults?.[0]?.id === tunnels[0].id))
  // Simulate a server that has reached MaxSessions. Neither existing shell
  // should be released and the application must not retry with a fresh login.
  const [client] = server._clients
  const [acceptSession] = client.listeners('session')
  client.removeListener('session', acceptSession)
  client.once('session', (accept, reject) => reject())
  await assert.rejects(open('refused', share(sibling)))
  let acceptLate
  client.once('session', accept => { acceptLate = accept })
  await assert.rejects(open('unanswered', { ...share(sibling), readyTimeout: 100 }), { message: 'SSH shell request timed out' })
  const late = acceptLate()
  await once(late, 'close')
  let closedWhileWaitingForPty
  client.once('session', accept => {
    const session = accept()
    session.on('pty', () => {}) // Keep the PTY acknowledgement pending.
    closedWhileWaitingForPty = once(session, 'close')
  })
  await assert.rejects(open('waiting-for-pty', { ...share(sibling), readyTimeout: 250 }), { message: 'SSH shell request timed out' })
  assert.ok(closedWhileWaitingForPty)
  await closedWhileWaitingForPty
  client.on('session', acceptSession)
  second.socket.send('echo independent-output\n')
  await waitFor(() => second.output.join('').includes('independent-output'))
  assert.ok(!first.output.join('').includes('independent-output'))

  // Hold one running command and one unconfirmed channel on the first tab.
  // The server must see both close while the second tab remains usable.
  client.removeListener('session', acceptSession)
  const runningSession = once(client, 'session')
  const running = terminals('first').runCmd('running-command', randomUUID())
  const [acceptRunning] = await runningSession
  const [acceptExec] = await once(acceptRunning(), 'exec')
  const exec = acceptExec()
  exec.resume()
  const execClosed = once(exec, 'close')
  const delayedSession = once(client, 'session')
  const pending = assert.rejects(terminals('first').runCmd('pending-command', randomUUID()), { message: 'SSH tab closed' })
  const [acceptPending] = await delayedSession
  client.on('session', acceptSession)

  const requested = once(client, 'request')
  const forwarding = terminals('first').manageTunnel({
    command: 'add',
    tunnel: { sshTunnel: 'remoteDynamicForward', sshTunnelRemotePort: 1080 }
  }, randomUUID(), resumedPeer, pageOwner)
  const [acceptForward, , requestName] = await requested
  assert.equal(requestName, 'tcpip-forward')
  assert.equal(liveShells.size, 2)
  first.socket.close()
  await waitFor(() => !terminals('first') && liveShells.size === 1)
  await Promise.all([running, execClosed, pending])
  await once(acceptPending(), 'close')
  acceptForward()
  const forward = (await forwarding).find(entry => entry.status === 'running')
  assert.ok(forward)
  assert.ok(resumedMessages.some(message => message.tabId === 'second' &&
    message.update?.sshTunnelResults?.some(entry => entry.id === forward.id && entry.status === 'running')))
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

test('SFTP cannot finish opening or fall back on a replaced SSH session', async t => {
  const { Sftp } = require('../../app/server/session-sftp')
  const state = require('../../app/server/global-state')
  const terminalId = randomUUID()
  t.after(() => state.removeSession(terminalId))
  for (const err of [null, new Error('Subsystem refused')]) {
    let complete
    state.setSession(terminalId, { conn: { sftp (callback) { complete = callback } } })
    const files = new Sftp({})
    t.after(() => files.kill())
    const opening = files.connect({ terminalId })
    state.setSession(terminalId, { conn: {} })
    let ended = false
    complete(err, { end () { ended = true } })
    await assert.rejects(opening, { message: 'SSH session disconnected' })
    assert.equal(ended, !err)
    assert.equal(state.getSession(files.pid), undefined)
  }
})

test('closing a file session discards its pending SFTP channel', async () => {
  const { Sftp } = require('../../app/server/session-sftp')
  const state = require('../../app/server/global-state')
  let complete
  const terminalId = randomUUID()
  const uid = randomUUID()
  state.setSession(terminalId, { conn: { sftp (callback) { complete = callback } } })
  try {
    for (const err of [null, new Error('Subsystem refused')]) {
      const files = new Sftp({ uid, terminalId })
      state.setSession(uid, files)
      const opening = files.connect({ uid, terminalId })
      files.kill()
      let ended = false
      complete(err, { end () { ended = true } })
      await assert.rejects(opening)
      assert.equal(ended, !err)
      assert.equal(state.getSession(uid), undefined)
    }
  } finally {
    state.removeSession(uid)
    state.removeSession(terminalId)
  }
})
