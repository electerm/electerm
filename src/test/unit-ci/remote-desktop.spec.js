const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')

test('a locked desktop blocks startup, while a missing RobotJS only blocks hosting', t => {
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
      return { powerMonitor, systemPreferences: { isTrustedAccessibilityClient: () => true } }
    }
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
