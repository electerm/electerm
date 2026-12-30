const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const { hostInput, prepareControl, watchSession } = require('../../app/lib/remote-platform')

test('Linux hosts use the X11 display of the sharing app across reconnects', t => {
  t.mock.property(process, 'platform', 'linux')
  t.mock.property(process, 'env', { ...process.env, DISPLAY: ':99', XDG_SESSION_TYPE: 'x11' })
  let display = ':0.0'
  const robot = {
    getXDisplayName: () => display,
    setXDisplayName: t.mock.fn(name => { display = name })
  }
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'robotjs') return robot
    return load.call(this, name, ...args)
  })
  assert.equal(hostInput(), robot)
  assert.equal(display, ':99')
  assert.equal(hostInput(), robot)
  assert.equal(robot.setXDisplayName.mock.callCount(), 1)
})

function setup () {
  const screen = new EventEmitter()
  const primary = { id: 7, bounds: { x: 0, y: 0, width: 1600, height: 900 }, scaleFactor: 1 }
  screen.getPrimaryDisplay = () => primary
  screen.getAllDisplays = () => [primary, { id: 8 }]
  const desktopCapturer = {
    getSources: async () => [{ display_id: '8' }, { display_id: '7' }]
  }
  const owner = {
    mainFrame: {},
    isDestroyed: () => false,
    session: {
      setDisplayMediaRequestHandler (handler) { this.handler = handler }
    }
  }
  const robot = { setMouseDelay () {}, setKeyboardDelay () {}, updateScreenMetrics () {} }
  const capture = overrides => new Promise(resolve => owner.session.handler({
    frame: owner.mainFrame, userGesture: true, videoRequested: true, ...overrides
  }, resolve))
  const control = prepareControl(owner, robot, () => control.release(), { desktopCapturer, screen })
  return { capture, control, desktopCapturer, owner, primary, screen }
}

test('one capture of the primary display is granted to the authenticated hosting frame without another click', async () => {
  const { capture, control, owner } = setup()
  assert.equal(await capture({ frame: {} }), null)
  assert.equal(await capture({ audioRequested: true }), null)
  assert.equal(await capture({ videoRequested: false }), null)
  assert.deepEqual(await capture({ userGesture: false }), { video: { display_id: '7' } })
  assert.equal(await capture(), null)
  control.release()
  assert.equal(owner.session.handler, null)
})

test('a display change aborts pending capture while a work area change does not', async () => {
  const { capture, owner, primary, screen } = setup()
  screen.emit('display-metrics-changed', {}, primary, ['workArea'])
  const pending = capture()
  screen.emit('display-metrics-changed', {}, primary, ['scaleFactor'])
  assert.equal(await pending, null)
  assert.equal(owner.session.handler, null)
  assert.deepEqual(screen.eventNames(), [])
})

test('changing a secondary display invalidates virtual desktop coordinates', () => {
  const { owner, screen } = setup()
  const secondary = screen.getAllDisplays()[1]
  screen.emit('display-metrics-changed', {}, secondary, ['workArea'])
  assert.equal(typeof owner.session.handler, 'function')
  screen.emit('display-metrics-changed', {}, secondary, ['bounds', 'workArea'])
  assert.equal(owner.session.handler, null)
  assert.deepEqual(screen.eventNames(), [])
})

test('an unidentified screen on a multi-display host is never selected', async () => {
  const { capture, control, desktopCapturer } = setup()
  desktopCapturer.getSources = async () => [{ display_id: '' }]
  assert.equal(await capture(), null)
  control.release()
})

test('Linux lock polling stops viewers and suspend stops the host', t => {
  t.mock.property(process, 'platform', 'linux')
  t.mock.timers.enable({ apis: ['setInterval'] })
  const monitor = new EventEmitter()
  let state = 'idle'
  let checks = 0
  monitor.getSystemIdleState = () => {
    checks++
    return state
  }
  const stopViewer = t.mock.fn(() => unwatchViewer())
  const stopHost = t.mock.fn(() => unwatchHost())
  const unwatchViewer = watchSession(monitor, stopViewer)
  const unwatchHost = watchSession(monitor, stopHost, { hosting: true })
  t.mock.timers.tick(500)
  assert.equal(monitor.listenerCount('suspend'), 2)
  assert.equal(stopViewer.mock.callCount(), 0)
  state = 'locked'
  t.mock.timers.tick(500)
  assert.equal(stopViewer.mock.callCount(), 1)
  assert.equal(stopHost.mock.callCount(), 0)
  assert.equal(monitor.listenerCount('lock-screen'), 0)
  monitor.emit('suspend')
  assert.equal(stopHost.mock.callCount(), 1)
  assert.deepEqual(monitor.eventNames(), [])
  t.mock.timers.tick(1000)
  assert.equal(checks, 2)
})
