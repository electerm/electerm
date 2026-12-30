const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const { registerWindow, removeWindow } = require('../../app/lib/window-manager')
const { watchSession } = require('../../app/lib/remote-platform')

test('only the hosting document handles a remote invitation and control across windows', async t => {
  const documents = createDesktopDocuments({ connected: true, send () {} })
  const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleState: () => 'active' })
  const preferences = { network: 'official', autoStart: true }
  const control = { handle: t.mock.fn(), release: t.mock.fn() }
  const links = []
  function createInternet (server, notify) {
    const link = {
      notify,
      listen () {},
      async connect () {},
      answer: t.mock.fn(),
      close: t.mock.fn(() => notify('closed'))
    }
    links.push(link)
    return link
  }
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'electron') return { powerMonitor }
    if (name === './last-state') return { get: async () => preferences }
    if (name === './remote-internet') return { createInternet }
    if (name === './remote-signaling') return {}
    if (name === './key-bind') return { setRemoteFocus () {} }
    if (name === './remote-platform') {
      return { hostInput () {}, prepareControl: () => control, watchSession }
    }
    if (name === './remote-password') {
      return { createTemporaryPassword () {}, async credentials () {}, passwordMode: async () => 'temporary' }
    }
    return load.call(this, name, ...args)
  })
  const { dispatch } = require('../../app/lib/remote-desktop')
  function open (slot, secondary) {
    const messages = []
    const webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: (...args) => messages.push(args)
    })
    const win = registerWindow({
      webContents, isMinimized: () => true, restore: t.mock.fn(), show: t.mock.fn(), focus: t.mock.fn()
    }, { slot, secondary })
    t.after(() => removeWindow(win))
    const login = () => documents.authorize(documents.current(webContents))
    const call = (...args) => dispatch(documents, documents.current(webContents), ...args)
    return { win, messages, login, call }
  }
  // Restored windows can open in a different order from their saved slots.
  const first = open(4, false)
  const second = open(0, true)
  t.after(() => documents.close())
  first.login()
  second.login()
  const changed = ['remote-desktop', { type: 'hostChanged' }]
  async function expectOther (step) {
    assert.deepEqual(second.messages.splice(0), [changed])
    assert.deepEqual(await second.call('hostState'), {
      preferences, passwordMode: 'temporary', secondary: true, otherHostStep: step
    })
  }
  const options = { server: 'official' }
  first.call('listen', 'host', options)
  const [host] = links
  assert.equal((await first.call('hostState')).secondary, false)
  await expectOther('starting')
  const invitation = { link: 'private-link', password: 'private-password' }
  host.notify('invitation', invitation)
  assert.deepEqual(first.messages.at(-1)[1].value, invitation)
  await expectOther('listening')
  assert.throws(() => second.call('listen', 'other', options), /already running/)
  assert.throws(() => second.call('temporaryPassword'), /hidden/)
  assert.throws(() => second.call('savePreferences', null, preferences), /another window/)
  second.call('showHost')
  assert.equal(first.win.restore.mock.callCount(), 1)
  assert.equal(first.win.focus.mock.callCount(), 1)
  assert.deepEqual(first.messages.at(-1), ['remote-desktop', { type: 'showHost' }])

  second.win.webContents.emit('did-navigate')
  documents.current(second.win.webContents)
  host.notify('authenticated', { viewer: 'private-address', sdp: 'private-offer' })
  assert.deepEqual(second.messages, [])
  second.login()
  assert.equal((await second.call('hostState')).otherHostStep, 'connecting')
  second.call('answer', 'host', 'wrong-answer')
  assert.equal(host.answer.mock.callCount(), 0)
  first.call('answer', 'host', 'answer')
  first.call('active', 'host')
  await expectOther('connected')
  second.call('input', 'host', {})
  second.call('stop', 'host')
  assert.equal(control.handle.mock.callCount(), 0)
  assert.equal(host.close.mock.callCount(), 0)

  // One desktop can host an incoming session and view a different one.
  // Locking it only closes the outgoing viewer.
  second.call('connect', 'outgoing', options)
  const outgoing = links.at(-1)
  powerMonitor.emit('lock-screen')
  assert.equal(outgoing.close.mock.callCount(), 1)
  assert.equal(host.close.mock.callCount(), 0)
  assert.equal(control.release.mock.callCount(), 0)
  assert.equal((await second.call('hostState')).otherHostStep, 'connected')
  assert.deepEqual(second.messages.pop()[1], { id: 'outgoing', type: 'closed', value: undefined, stopped: true })

  second.call('connect', 'viewer', options)
  const viewer = links.at(-1)
  first.win.webContents.emit('did-navigate')
  await expectOther(null)
  assert.equal(control.release.mock.callCount(), 1)
  assert.equal(viewer.close.mock.callCount(), 0)
  first.login()
  first.messages.length = 0
  second.call('listen', 'other', options)
  assert.deepEqual(first.messages, [changed])
  assert.equal((await first.call('hostState')).otherHostStep, 'starting')
  second.win.webContents.emit('destroyed')
  assert.equal(viewer.close.mock.callCount(), 1)
  assert.equal((await first.call('hostState')).otherHostStep, null)

  // A listener started before lock still accepts an authenticated viewer.
  first.call('listen', 'locking', options)
  const locking = links.at(-1)
  locking.notify('invitation', invitation)
  powerMonitor.getSystemIdleState = () => 'locked'
  powerMonitor.emit('lock-screen')
  assert.equal(locking.close.mock.callCount(), 0)
  locking.notify('paired')
  locking.notify('authenticated', { viewer: 'server', sdp: 'offer' })
  assert.equal(first.messages.at(-1)[1].type, 'authenticated')
  first.call('answer', 'locking', 'answer')
  first.call('active', 'locking')
  assert.equal(locking.answer.mock.callCount(), 1)
  locking.close()

  // Only the same document can resume the same listener while locked.
  const resume = { ...options, retryOf: 'locking' }
  const other = open(2, true)
  other.login()
  powerMonitor.emit('lock-screen')
  first.call('stop', 'locking', { retry: true })
  other.call('stop', 'locking')
  assert.throws(() => first.call('listen', 'new', options), /unlock/i)
  assert.throws(() => first.call('connect', 'viewer', resume), /unlock/i)
  assert.throws(() => other.call('listen', 'other', resume), /manually/)
  assert.throws(() => first.call('listen', 'other', { ...resume, server: 'other.example' }), /manually/)
  assert.throws(() => first.call('listen', 'other', { ...resume, retryOf: 'different' }), /manually/)
  first.call('listen', 'resumed', resume)
  links.at(-1).notify('paired')
  links.at(-1).close()
  powerMonitor.emit('suspend')
  powerMonitor.getSystemIdleState = () => 'active'
  assert.throws(() => first.call('listen', 'retry', { ...options, retryOf: 'resumed' }), /manually/)
  first.call('listen', 'manual', options)
  links.at(-1).notify('paired')
  links.at(-1).close()
  assert.equal(powerMonitor.listenerCount('suspend'), 1)
  first.call('stop', 'manual')
  assert.throws(() => first.call('listen', 'retry', { ...options, retryOf: 'manual' }), /manually/)
  assert.deepEqual(powerMonitor.eventNames(), [])
})
