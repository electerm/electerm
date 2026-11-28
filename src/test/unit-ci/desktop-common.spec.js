process.env.NODE_ENV = 'development'
process.env.tokenElecterm = 'fixture-token'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { MessageChannel } = require('node:worker_threads')
const { randomUUID } = require('node:crypto')
const { createDesktopCommonHost } = require('../../app/lib/desktop-common-host')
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
  const attach = createDesktopCommonHost(main)
  initDesktopCommon(backend, verifyWs, dispatch)
  const disconnect = () => {
    main.connected = backend.connected = false
    backend.emit('disconnect')
    main.emit('disconnect')
  }
  t.after(disconnect)
  function createWindow () {
    const win = new EventTarget()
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
        attach(mainPort, token)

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
  return { createWindow, disconnect }
}

test('desktop common rejects an invalid token and a locked backend, then opens after login', async t => {
  const { createWindow } = await fixture(t)
  const { desktopAuthLocked, requireAuth } = serverEnv({ requireAuth: 'stored-password-hash' }, {}, 'en-US')
  Object.assign(process.env, { desktopAuthLocked, requireAuth })
  state.authed = false
  t.after(() => {
    delete process.env.requireAuth
    delete process.env.desktopAuthLocked
    state.authed = false
  })
  const win = createWindow()
  await assert.rejects(win.et.openCommonChannel('wrong'), /not valid request/)
  await assert.rejects(win.et.openCommonChannel('fixture-token'), /auth required/)
  state.authed = true
  const peer = await win.et.openCommonChannel('fixture-token')
  const reply = new Promise((resolve, reject) => peer.once(resolve, 'list', reject))
  peer.s({ action: 'fs', func: 'statCustom', args: [__filename], id: 'list' })
  assert.equal((await reply).data.isF, true)
  const bad = new Promise((resolve, reject) => peer.once(resolve, 'bad', reject))
  peer.s({ action: 'unknown', id: 'bad' })
  assert.match((await bad).error.message, /Unknown common action/)
})

test('standalone common websocket keeps its original auth setting', t => {
  t.after(() => { delete process.env.requireAuth })
  const req = { query: { token: 'fixture-token' } }
  for (const value of ['', 'no', 'false', '0']) {
    process.env.requireAuth = value
    assert.doesNotThrow(() => verifyWs(req))
  }
  process.env.requireAuth = 'yes'
  assert.throws(() => verifyWs(req), /auth required/)
})

test('the desktop password lock follows configuration with either session transport', t => {
  t.after(() => {
    delete process.env.desktopAuthLocked
    delete process.env.requireAuth
    delete process.env.ELECTERM_DESKTOP_SESSION_PORT
  })
  const req = { query: { token: 'fixture-token' } }
  for (const enabled of ['0', '1']) {
    process.env.ELECTERM_DESKTOP_SESSION_PORT = enabled
    for (const hash of ['', 'stored-password-hash']) {
      const { desktopAuthLocked, requireAuth } = serverEnv({ requireAuth: hash }, {}, 'en-US')
      Object.assign(process.env, { desktopAuthLocked, requireAuth })
      if (hash) assert.throws(() => verifyWs(req), /auth required/)
      else assert.doesNotThrow(() => verifyWs(req))
    }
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
