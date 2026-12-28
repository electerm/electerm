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
  assert.throws(() => dispatch(documents, 'doc', 'listen', 'session', { autoStart: true }), /locked at startup/)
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

test('a failed preference write cannot roll back a newer startup switch save', async t => {
  const hook = Module.registerHooks({
    resolve (name, context, next) {
      if (name === '../common/message') {
        return { shortCircuit: true, url: 'data:text/javascript,export default { error () {} }' }
      }
      return next(name, context)
    }
  })
  const remoteHost = {}
  let saved
  const pre = {
    async runGlobalAsync (_, action, id, data) {
      if (data.port === 7443) throw new Error('write failed')
      saved = data
    }
  }
  global.window = { store: { remoteHost }, pre }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { savePreferences } = await import('../../client/components/electerm-remote/host.js')
  const preferences = { host: '127.0.0.1', port: 7443, autoStart: true }
  savePreferences(preferences)
  await savePreferences({ ...preferences, port: 7444 })
  assert.equal(saved.autoStart, true)
  assert.deepEqual(remoteHost.preferences, saved)
  await savePreferences({ ...preferences, autoStart: false })
  assert.equal(remoteHost.preferences.autoStart, true)
})
