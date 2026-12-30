const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const { registerWindow, removeWindow } = require('../../app/lib/window-manager')

test('only the hosting document handles a remote invitation and control across windows', async t => {
  const documents = createDesktopDocuments({ connected: true, send () {} })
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
    if (name === 'electron') return { powerMonitor: { getSystemIdleState: () => 'active' } }
    if (name === './last-state') return { get: async () => preferences }
    if (name === './remote-internet') return { createInternet }
    if (name === './remote-signaling') return {}
    if (name === './key-bind') return { setRemoteFocus () {} }
    if (name === './remote-platform') {
      return { hostInput () {}, prepareControl: () => control, watchSession: () => () => {} }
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

  second.call('connect', 'viewer', options)
  first.win.webContents.emit('did-navigate')
  await expectOther(null)
  assert.equal(control.release.mock.callCount(), 1)
  assert.equal(links[1].close.mock.callCount(), 0)
  first.login()
  first.messages.length = 0
  second.call('listen', 'other', options)
  assert.deepEqual(first.messages, [changed])
  assert.equal((await first.call('hostState')).otherHostStep, 'starting')
  second.win.webContents.emit('destroyed')
  assert.equal(links[1].close.mock.callCount(), 1)
  assert.equal((await first.call('hostState')).otherHostStep, null)
})
