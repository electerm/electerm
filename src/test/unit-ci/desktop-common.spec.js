process.env.NODE_ENV = 'development'
process.env.tokenElecterm = 'fixture-token'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { MessageChannel } = require('node:worker_threads')
const { randomUUID } = require('node:crypto')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const { createDesktopCommonHost } = require('../../app/lib/desktop-common-host')
const authorization = require('../../app/server/desktop-authorization')
const { initDesktopCommon } = require('../../app/server/desktop-common')
const { serverEnv } = require('../../app/server/child-process')
const { dispatchCommon, verifyWs } = require('../../app/server/dispatch-center')
const state = require('../../app/server/global-state')

async function fixture (t, dispatch = dispatchCommon) {
  const { installDesktopCommon } = await import('../../client/entry/desktop-common.js')
  const main = new EventEmitter()
  const backend = new EventEmitter()
  for (const [self, peer] of [[main, backend], [backend, main]]) {
    self.connected = true
    self.send = (msg, cb) => queueMicrotask(() => {
      if (!self.connected) return cb(new Error('Disconnected'))
      peer.emit('message', msg)
      cb(null)
    })
  }
  const documents = createDesktopDocuments(main)
  const host = createDesktopCommonHost(main, documents)
  authorization.listen(backend)
  initDesktopCommon(backend, verifyWs, dispatch)
  const disconnect = () => {
    main.connected = backend.connected = false
    backend.emit('disconnect')
    main.emit('disconnect')
  }
  t.after(disconnect)
  function createWindow () {
    const win = new EventTarget()
    win.owner = new EventEmitter()
    win.et = {}
    win.location = { origin: 'http://127.0.0.1:30000' }
    win.crypto = { randomUUID }
    win.api = {
      requestCommonChannel (id, token) {
        const { port1, port2 } = new MessageChannel()
        // Electron main receives {data, ports}, Node MessagePort emits data.
        const mainPort = new EventEmitter()
        mainPort.start = () => port1.start()
        mainPort.close = () => port1.close()
        mainPort.postMessage = data => port1.postMessage(data)
        port1.on('message', data => mainPort.emit('message', { data }))
        port1.on('close', () => mainPort.emit('close'))
        host.open(win.owner, mainPort, token)

        const event = new Event('message')
        Object.assign(event, {
          origin: win.location.origin,
          source: win,
          data: { type: 'electerm-common-channel', requestId: id },
          ports: [port2]
        })
        win.dispatchEvent(event)
      }
    }
    installDesktopCommon(win)
    return win
  }
  return { createWindow, disconnect, documents }
}

test('desktop common rejects an invalid token and a locked backend, then opens after login', async t => {
  const { createWindow, documents } = await fixture(t)
  process.env.desktopDocumentAuth = serverEnv({ requireAuth: 'stored-password-hash' }, {}, 'en-US').desktopDocumentAuth
  state.authed = false
  t.after(() => {
    delete process.env.requireAuth
    delete process.env.desktopDocumentAuth
    state.authed = false
  })
  const win = createWindow()
  await assert.rejects(win.et.openCommonChannel('wrong'), /not valid request/)
  const documentId = documents.current(win.owner)
  // Even an existing standalone login cannot grant access to a desktop document.
  state.authed = true
  await assert.rejects(win.et.openCommonChannel(documentId), /auth required/)
  assert.equal(documents.authorize(documentId), true)
  const peer = await win.et.openCommonChannel(documentId)
  const reply = new Promise((resolve, reject) => peer.once(resolve, 'list', reject))
  peer.s({ action: 'fs', func: 'statCustom', args: [__filename], id: 'list' })
  assert.equal((await reply).data.isF, true)
  const bad = new Promise((resolve, reject) => peer.once(resolve, 'bad', reject))
  peer.s({ action: 'unknown', id: 'bad' })
  assert.match((await bad).error.message, /Unknown common action/)

  const other = createWindow()
  const otherId = documents.current(other.owner)
  await assert.rejects(other.et.openCommonChannel(documentId), /not valid request/)
  assert.equal(documents.authorize(otherId), true)
  const otherPeer = await other.et.openCommonChannel(otherId)
  const pending = new Promise((resolve, reject) => peer.once(resolve, 'pending', reject))
  win.owner.emit('did-navigate-in-page')
  assert.equal(documents.current(win.owner), documentId)
  win.owner.emit('did-navigate')
  await assert.rejects(pending, /Document closed/)
  assert.equal(documents.authorize(documentId), false)
  assert.throws(() => verifyWs({ query: { token: documentId } }), /auth required/)
  assert.equal(otherPeer.connected, true)
  assert.equal(verifyWs({ query: { token: otherId } }), otherId)
  const replacement = documents.current(win.owner)
  assert.notEqual(replacement, documentId)
  await assert.rejects(win.et.openCommonChannel(replacement), /auth required/)
  assert.equal(documents.authorize(replacement), true)
  assert.equal((await win.et.openCommonChannel(replacement)).connected, true)
})

test('desktop native sockets require their document grant with either session transport', t => {
  const authorization = require('../../app/server/desktop-authorization')
  t.after(() => authorization.clear())
  t.after(() => {
    delete process.env.desktopDocumentAuth
    delete process.env.requireAuth
    delete process.env.ELECTERM_DESKTOP_SESSION_PORT
  })
  const req = { query: { token: 'fixture-token' } }
  for (const enabled of ['0', '1']) {
    process.env.ELECTERM_DESKTOP_SESSION_PORT = enabled
    process.env.desktopDocumentAuth = serverEnv({}, {}, 'en-US').desktopDocumentAuth
    assert.throws(() => verifyWs(req), /auth required/)
    authorization.authorize(req.query.token)
    assert.equal(verifyWs(req), req.query.token)
    authorization.revoke(req.query.token)
  }
})

test('two windows can have the same prompt id and only their own replies are delivered', async t => {
  const delivered = new EventEmitter()
  const f = await fixture(t, (peer, msg) => {
    assert.equal(peer.isDesktop, true)
    peer.once(answer => delivered.emit(msg.id, answer.results), 'question')
    peer.s({ action: 'session-interactive', id: 'question', tabId: msg.id })
  })
  const a = await f.createWindow().et.openCommonChannel('fixture-token')
  const b = await f.createWindow().et.openCommonChannel('fixture-token')
  const first = once(delivered, 'A')
  const second = once(delivered, 'B')
  a.s({ action: 'test-terminal', id: 'A' })
  b.s({ action: 'test-terminal', id: 'B' })
  a.addEventListener('message', () => a.s({ id: 'question', results: ['A'] }), { once: true })
  b.addEventListener('message', () => b.s({ id: 'question', results: ['B'] }), { once: true })
  assert.deepEqual(await Promise.all([first, second]), [[['A']], [['B']]])
})

test('closed common rejects outstanding requests, cancels open prompts and reopens with existing subscribers', async t => {
  const requests = []
  const cancelled = new EventEmitter()
  const f = await fixture(t, (peer, msg) => {
    requests.push(msg.action)
    if (msg.action === 'prompt') {
      peer.s({ action: 'session-interactive', id: 'pw', tabId: 'tab' })
      peer.once(answer => cancelled.emit('answer', answer.results), 'pw')
    } else {
      peer.s({ action: 'ssh-tunnel-result', id: msg.id })
    }
  })
  const win = f.createWindow()
  const peer = await win.et.openCommonChannel('fixture-token')
  const received = new EventEmitter()
  const actions = []
  peer.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data)
    actions.push(msg.action)
    received.emit(msg.action)
  })
  const unfinished = new Promise((resolve, reject) => peer.once(resolve, 'request', reject))
  const prompt = once(received, 'session-interactive')
  peer.s({ action: 'prompt', id: 'request' })
  await prompt
  const answer = once(cancelled, 'answer')
  peer.close()
  await assert.rejects(unfinished, /closed/)
  assert.deepEqual(await answer, [[]])
  assert.equal(await win.et.openCommonChannel('fixture-token'), peer)
  const tunnel = once(received, 'ssh-tunnel-result')
  peer.s({ action: 'tunnel', id: 'new' })
  await tunnel
  assert.deepEqual(requests, ['prompt', 'tunnel'])
  assert.deepEqual(actions, ['session-interactive', 'session-interactive-close', 'ssh-tunnel-result'])

  const pending = new Promise((resolve, reject) => peer.once(resolve, 'lost', reject))
  f.disconnect()
  await assert.rejects(pending, /disconnected/i)
})

function startBackend (t) {
  const { fork } = require('node:child_process')
  const backend = fork(require.resolve('../../app/server/server.js'), {
    env: { ...process.env, desktopDocumentAuth: '1', ELECTERM_DESKTOP_SESSION_PORT: '1', electermHost: '127.0.0.1', electermPort: '0' },
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  })
  t.after(() => backend.kill())
  return backend
}

test('the desktop backend exits if main disconnects before opening a window', { timeout: 10000 }, async t => {
  const backend = startBackend(t)
  const [ready] = await once(backend, 'message')
  assert.equal(ready.serverInited, true)
  const exited = once(backend, 'exit')
  backend.disconnect()
  assert.deepEqual(await exited, [0, null])
})

test('an existing SSH worker follows the document across common ports while RPC replies stay on their initiating port', { timeout: 15000 }, async t => {
  const { on } = require('node:events')
  const backend = startBackend(t)
  const messages = on(backend, 'message')
  t.after(() => messages.return())
  const next = async () => (await messages.next()).value[0]
  const common = (id, action, data, documentId) => backend.send({ type: 'desktop-common', id, action, data, documentId })
  async function open (id, doc) {
    common(id, 'open', doc, doc)
    assert.deepEqual(await next(), { type: 'desktop-common', id, action: 'open' })
  }
  assert.equal((await next()).serverInited, true)
  const doc = randomUUID()
  const other = randomUUID()
  backend.send({ type: 'desktop-authorization', action: 'authorize', documentId: doc })
  await open('original', doc)
  common('original', 'message', { action: 'create-terminal', id: 'create', body: { type: 'ssh', uid: 'shell' } })
  const spawn = await next()
  assert.equal(spawn.action, 'spawn')
  const worker = data => backend.send({ type: 'desktop-session', token: spawn.token, action: 'message', data })
  worker({ serverInited: true })
  assert.equal((await next()).data.data.action, 'create-terminal')
  worker({ id: 'create', data: 'shell' })
  const endpoint = (await next()).data.data
  assert.equal(endpoint.pid, 'shell')

  // Hold an RPC response across the handoff. Another open document must
  // never receive either the session's notifications or the old RPC reply.
  common('original', 'message', { action: 'exec-cmd', id: 'pending', pid: 'shell', cmd: 'echo ready' })
  assert.equal((await next()).data.data.id, 'pending')
  const prompt = { action: 'session-interactive', tabId: 'shell', id: 'prompt' }
  worker({ type: 'common', data: prompt })
  assert.equal((await next()).id, 'original')
  await open('replacement', doc)
  backend.send({ type: 'desktop-authorization', action: 'authorize', documentId: other })
  await open('other-window', other)
  worker({ id: 'pending', data: 'ready' })
  assert.deepEqual(await next(), { type: 'desktop-common', id: 'original', action: 'message', data: { id: 'pending', data: 'ready' } })
  worker({ type: 'common', data: { ...prompt, action: 'session-interactive-close' } })
  assert.equal((await next()).id, 'original')
  common('original', 'close')
  const warning = { action: 'x11-warning', tabId: 'shell', message: 'Display unavailable' }
  worker({ type: 'common', data: warning })
  // An acknowledged request also serves as a barrier if the warning is lost.
  common('replacement', 'message', { action: 'resize-terminal', id: 'resize' })
  assert.deepEqual(await next(), { type: 'desktop-common', id: 'replacement', action: 'message', data: warning })
  assert.equal((await next()).data.id, 'resize')

  worker({ type: 'common', data: prompt })
  assert.deepEqual((await next()).data, prompt)
  common('other-window', 'message', { id: 'prompt', results: ['wrong window'] })
  common('replacement', 'message', { id: 'prompt', results: ['confirmed'] })
  assert.deepEqual((await next()).data, { id: 'prompt', results: ['confirmed'] })
  common('replacement', 'close')
  worker({ type: 'common', data: { ...prompt, id: 'detached' } })
  assert.deepEqual((await next()).data, { id: 'detached', results: [] })
  await open('restored', doc)
  worker({ type: 'common', data: warning })
  assert.deepEqual(await next(), { type: 'desktop-common', id: 'restored', action: 'message', data: warning })

  // Moving the tab reassigns notifications and the ability to open another
  // shell, even while the original document and its port are still alive.
  backend.send({ type: 'desktop-session', token: spawn.token, action: 'transfer', pid: 'shell', documentId: other })
  worker({ type: 'common', data: warning })
  assert.deepEqual(await next(), { type: 'desktop-common', id: 'other-window', action: 'message', data: warning })
  const shareFrom = { pid: endpoint.pid, token: endpoint.shareToken }
  const share = { action: 'create-terminal', id: 'duplicate', body: { type: 'ssh', uid: 'copy', shareFrom } }
  common('restored', 'message', share)
  assert.match((await next()).data.error.message, /Source SSH connection unavailable/)
  common('other-window', 'message', share)
  const request = await next()
  assert.equal(request.token, spawn.token)
  assert.equal(request.data.data.action, 'share-ssh-terminal')
  const { shareToken, documentId } = request.data.data.body
  assert.equal(documentId, other)
  worker({ type: 'ssh-shell-added', pid: 'copy', token: shareToken, documentId })
  worker({ id: 'duplicate', data: 'copy' })
  assert.equal((await next()).data.data.pid, 'copy')
  backend.send({ type: 'desktop-session', token: spawn.token, action: 'transfer', pid: 'shell', documentId: doc })
  worker({ type: 'common', data: { ...warning, tabId: 'copy' } })
  worker({ type: 'common', data: warning })
  assert.equal((await next()).id, 'other-window')
  assert.equal((await next()).id, 'restored')
})
