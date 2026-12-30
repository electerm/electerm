const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')

test('a locked desktop blocks startup, while a missing RobotJS only blocks hosting', t => {
  const app = new EventEmitter()
  const powerMonitor = new EventEmitter()
  let state = 'locked'
  powerMonitor.getSystemIdleState = () => state
  const connect = t.mock.fn(async () => {})
  const load = Module._load
  let attempts = 0
  let failure
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'robotjs') {
      attempts++
      throw failure
    }
    if (name === 'electron') {
      return { app, powerMonitor, systemPreferences: { isTrustedAccessibilityClient: () => true } }
    }
    if (name === './lib/create-app') return { createApp: async () => app }
    if (name === './common/log') return { debug () {} }
    if (name === './key-bind') return { setRemoteFocus () {} }
    if (name === './remote-signaling') {
      return {
        createSignaling: (host, port, notify) => ({ connect, close: () => notify('closed') })
      }
    }
    return load.call(this, name, ...args)
  })
  // Exercise native loading even on headless Linux CI.
  t.mock.property(process, 'env', { ...process.env, DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' })
  require('../../app/app')
  app.emit('ready')
  const { dispatch } = require('../../app/lib/remote-desktop')
  const owner = { isDestroyed: () => false, send () {} }
  const documents = Object.assign(new EventEmitter(), { owner: () => owner })
  const call = action => dispatch(documents, 'doc', action, 'session', { sdp: 'offer' })
  for (const action of ['listen', 'connect']) {
    assert.throws(() => call(action), /unlock/i)
  }
  assert.deepEqual(powerMonitor.eventNames(), [])
  assert.deepEqual(documents.eventNames(), [])
  assert.equal(attempts, 0)
  assert.equal(connect.mock.callCount(), 0)
  state = 'idle'
  // Unlocking before login still requires a manual start on this launch.
  for (const server of [undefined, 'official', 'example.org:8443']) {
    assert.throws(() => dispatch(documents, 'doc', 'listen', 'session', { server, autoStart: true }), /locked at startup/)
  }
  assert.equal(attempts, 0)
  for (const code of ['MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED']) {
    failure = Object.assign(new Error(code), { code })
    assert.throws(() => call('listen'), { message: /RobotJS/, cause: failure })
    assert.deepEqual(powerMonitor.eventNames(), [])
    call('connect')
    call('stop')
  }
  assert.equal(attempts, 2)
  assert.equal(connect.mock.callCount(), 2)
  assert.deepEqual(documents.eventNames(), [])
})

function loadHost (t, remoteHost, pre) {
  const hook = Module.registerHooks({
    resolve (name, context, next) {
      if (name === '../common/message') {
        return { shortCircuit: true, url: 'data:text/javascript,export default { error () {} }' }
      }
      return next(name, context)
    }
  })
  global.window = {
    store: { remoteHost },
    pre,
    crypto: { randomUUID: () => 'host' },
    api: { onRemoteDesktop: () => () => {} },
    RTCPeerConnection: class { close () {} }
  }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  return import('../../client/components/electerm-remote/host.js')
}

test('startup restores legacy LAN and Internet preferences and passes the startup flag to the desktop', async t => {
  const remoteHost = {}
  const calls = []
  let saved
  const { initHost } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      if (action === 'hostState') return { preferences: saved, passwordMode: 'temporary', secondary: false }
      if (action === 'listen') calls.push(data)
    }
  })
  const lan = { host: '127.0.0.1', port: 7443, autoStart: true }
  const customServer = 'example.org:8443'
  for (const [preferences, expected] of [
    [lan, [lan]],
    [{ ...lan, network: 'official', customServer }, [{ server: 'official', autoStart: true }]],
    [{ ...lan, network: 'custom', customServer }, [{ server: customServer, autoStart: true }]],
    [{ ...lan, network: 'custom', customServer: '' }, []],
    [{ ...lan, network: 'custom', customServer: 'official' }, []],
    [{ ...lan, network: 'custom', customServer: 'user:pass@host' }, []],
    [{ ...lan, network: 'custom', customServer, autoStart: false }, []]
  ]) {
    saved = preferences
    const dispose = initHost()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(remoteHost.preferences.network, preferences.network || 'lan')
    assert.deepEqual(calls.splice(0), expected)
    dispose()
  }
})

test('a failed preference write cannot roll back a newer startup switch save', async t => {
  const remoteHost = {}
  let saved
  const { savePreferences } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      if (data.port === 7443) throw new Error('write failed')
      saved = data
    }
  })
  const preferences = { network: 'lan', customServer: '', host: '127.0.0.1', port: 7443, autoStart: true }
  savePreferences(preferences)
  await savePreferences({ ...preferences, port: 7444 })
  assert.equal(saved.autoStart, true)
  assert.deepEqual(remoteHost.preferences, saved)
  await savePreferences({ ...preferences, autoStart: false })
  assert.equal(remoteHost.preferences.autoStart, true)
})

test('editing a custom server preserves other windows’ changes to the startup switch', async t => {
  const remoteHost = {}
  const preferences = { network: 'custom', customServer: 'example.org', autoStart: false }
  const writes = []
  const { initHost, savePreferences } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      if (action === 'hostState') return { preferences, passwordMode: 'temporary', secondary: true }
      if (action === 'savePreferences') writes.push(data)
    }
  })
  const dispose = initHost()
  await new Promise(resolve => setImmediate(resolve))
  await savePreferences({ ...remoteHost.preferences, customServer: 'example.org:8443' })
  assert.deepEqual(writes, [{ customServer: 'example.org:8443' }])
  dispose()
})

test('a late settings refresh updates startup without changing the running listener', t => lateRefresh(t, 'listening'))
test('a refresh begun before Start does not cancel a pending reconnect', t => lateRefresh(t, 'retry'))
test('a takeover cancels a pending reconnect', t => lateRefresh(t, 'takeover'))

async function lateRefresh (t, scenario) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const remoteHost = {}
  const initial = { network: 'custom', customServer: 'first.example:443', autoStart: false }
  const delayed = Promise.withResolvers()
  let reads = 0
  const writes = []
  const servers = []
  const { initHost, startHost, stopHost, savePreferences } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      if (action === 'hostState') return reads++ ? delayed.promise : { preferences: initial, secondary: false }
      if (action === 'savePreferences') writes.push(data)
      if (action === 'listen') servers.push(data.server)
    }
  })
  let notify
  window.api.onRemoteDesktop = cb => { notify = cb; return () => {} }
  const disconnect = () => {
    notify({ id: 'host', type: 'paired' })
    notify({ id: 'host', type: 'closed', value: 'Disconnected' })
  }
  const dispose = initHost()
  try {
    await new Promise(resolve => setImmediate(resolve))
    notify({ type: 'hostChanged' })
    await new Promise(resolve => setImmediate(resolve))
    startHost()
    notify({ id: 'host', type: 'invitation', value: { mode: 'static', link: 'first' } })
    const duringRetry = scenario !== 'listening'
    if (duringRetry) disconnect()
    delayed.resolve({
      preferences: { ...initial, customServer: 'second.example:443', autoStart: true },
      passwordMode: 'static',
      otherHostStep: scenario === 'takeover' ? 'listening' : null
    })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(remoteHost.preferences.autoStart, true)
    if (scenario === 'takeover') {
      t.mock.timers.tick(1000)
      assert.deepEqual(servers, [initial.customServer])
      assert.equal(remoteHost.otherWindow, true)
      assert.equal(remoteHost.step, 'listening')
      assert.equal(remoteHost.listeningPreferences, null)
      return
    }
    assert.equal(remoteHost.step, duringRetry ? 'starting' : 'listening')
    if (!duringRetry) assert.equal(remoteHost.invitation.link, 'first')
    assert.equal(remoteHost.listeningPreferences.customServer, initial.customServer)
    await savePreferences({ ...remoteHost.preferences, autoStart: false })
    assert.deepEqual(writes, [{ autoStart: false }])
    if (!duringRetry) disconnect()
    t.mock.timers.tick(1000)
    assert.deepEqual(servers, [initial.customServer, initial.customServer])
    stopHost()
    assert.equal(remoteHost.listeningPreferences, null)
    assert.equal(remoteHost.preferences.customServer, 'second.example:443')
    assert.equal(remoteHost.preferences.autoStart, false)
  } finally {
    dispose()
  }
}

test('a reusable link retries only as a continuation of the previous host', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const remoteHost = { preferences: { network: 'official' } }
  const attempts = []
  const { startHost } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      if (action === 'listen') attempts.push(data)
    }
  })
  let notify
  window.api.onRemoteDesktop = cb => { notify = cb; return () => {} }
  startHost()
  notify({ id: 'host', type: 'paired' })
  notify({ id: 'host', type: 'closed', value: 'Disconnected' })
  t.mock.timers.tick(1000)
  assert.deepEqual(attempts, [
    { server: 'official', autoStart: false },
    { server: 'official', autoStart: false, retryOf: 'host' }
  ])
  notify({ id: 'host', type: 'paired' })
  notify({ id: 'host', type: 'closed', value: 'Sharing stopped.', stopped: true })
  t.mock.timers.tick(1000)
  assert.equal(attempts.length, 2)
  assert.equal(remoteHost.step, 'idle')
})

test('Stop listening cancels the scheduled retry in the renderer and desktop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const remoteHost = { preferences: { network: 'official' } }
  const calls = []
  const { startHost, stopHost } = await loadHost(t, remoteHost, {
    async runGlobalAsync (_, action, id, data) {
      calls.push([action, id, data?.retry])
    }
  })
  let notify
  window.api.onRemoteDesktop = cb => { notify = cb; return () => {} }
  startHost()
  notify({ id: 'host', type: 'paired' })
  notify({ id: 'host', type: 'closed', value: 'Disconnected' })
  stopHost()
  t.mock.timers.tick(1000)
  assert.deepEqual(calls, [
    ['listen', 'host', undefined],
    ['stop', 'host', true],
    ['stop', 'host', undefined]
  ])
  assert.equal(remoteHost.step, 'idle')
})
