const { test } = require('node:test')
const assert = require('node:assert/strict')
const { dirname, join } = require('node:path')
const { pathToFileURL } = require('node:url')

async function fixture (t) {
  const { installPinchZoom } = await import('../../client/common/pinch-zoom.js')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let zoom = 1
  const saved = []
  const store = {
    isTouchDevice: false,
    zoom (level, relative, preview) {
      zoom = level
      if (!preview) saved.push(level)
    }
  }
  global.window = Object.assign(new EventTarget(), {
    store,
    pre: { getZoomFactor: () => zoom }
  })
  const dispose = installPinchZoom()
  t.after(() => {
    dispose()
    delete global.window
  })
  function fire (type, props) {
    const event = Object.assign(new Event(type, { cancelable: true }), props)
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { store, saved, fire, dispose, zoom: () => zoom }
}

test('trackpad deltas accumulate at the current page zoom and commit once per burst', async t => {
  const { fire, saved, zoom } = await fixture(t)
  window.addEventListener('wheel', () => assert.fail('pinch reached the shortcut recorder'), true)
  const pinch = scale => fire('wheel', { ctrlKey: true, deltaMode: 0, deltaY: -100 * Math.log(scale) / zoom() })
  assert.ok(pinch(1.25))
  pinch(1.2)
  assert.deepEqual(saved, [])
  t.mock.timers.tick(300)
  assert.deepEqual(saved, [1.5])
  pinch(1 / 1.5)
  t.mock.timers.tick(300)
  assert.deepEqual(saved, [1.5, 1])
})

test('plain scrolling, physical Ctrl and other modified wheels remain available to shortcuts', async t => {
  const { fire, saved, zoom, dispose } = await fixture(t)
  const wheel = props => fire('wheel', { ctrlKey: true, deltaMode: 0, deltaY: -10, ...props })
  for (const props of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { deltaMode: 1 }, { deltaY: 0 }]) {
    assert.equal(wheel(props), false)
  }
  fire('keydown', { ctrlKey: true })
  assert.equal(wheel(), false)
  assert.equal(zoom(), 1)
  fire('keyup', { ctrlKey: false })
  assert.ok(wheel())
  fire('keydown', { ctrlKey: true })
  fire('blur')
  assert.ok(wheel())
  dispose()
  assert.equal(wheel(), false)
  t.mock.timers.tick(500)
  assert.equal(saved.length, 2)
})

test('a mouse reports Control held across window focus changes', async t => {
  const { fire, zoom } = await fixture(t)
  const wheel = () => fire('wheel', { ctrlKey: true, deltaMode: 0, deltaY: -100 })
  for (const type of ['pointermove', 'pointerdown']) {
    fire('blur')
    fire('focus')
    fire(type, { pointerType: 'mouse', ctrlKey: true })
    assert.equal(wheel(), false)
  }
  assert.equal(zoom(), 1)
  fire('pointermove', { pointerType: 'mouse', ctrlKey: false })
  assert.ok(wheel())
})

test('touch pinches use screen distance and leave taps and parallel swipes alone', async t => {
  const { fire, store, saved, zoom } = await fixture(t)
  const touch = (type, ...positions) => fire(type, {
    touches: positions.map(screenX => ({ screenX, screenY: 20 }))
  })
  touch('touchstart', 10, 110)
  assert.equal(touch('touchmove', 10, 160), false)
  store.isTouchDevice = true
  touch('touchstart', 10)
  assert.equal(touch('touchmove', 40), false)
  touch('touchstart', 40, 140)
  assert.equal(touch('touchmove', 80, 181), false)
  assert.equal(zoom(), 1)
  assert.ok(touch('touchmove', 40, 190))
  assert.equal(zoom(), 1.5)
  assert.ok(touch('touchmove', 40, 120))
  assert.deepEqual(saved, [])
  touch('touchend', 40)
  assert.ok(touch('touchmove', 60))
  touch('touchend')
  assert.deepEqual(saved, [0.8])
  touch('touchstart', 10, 110)
  touch('touchcancel')
  assert.equal(touch('touchmove', 10, 210), false)
  assert.equal(zoom(), 0.8)
})

test('noVNC receives the complete pinch instead of a two-finger tap', async t => {
  const { fire, store, zoom } = await fixture(t)
  store.isTouchDevice = true
  const core = dirname(require.resolve('@novnc/novnc'))
  const { default: GestureHandler } = await import(pathToFileURL(join(core, 'input/gesturehandler.js')))
  const canvas = new EventTarget()
  canvas.closest = selector => selector === '.vnc-session-mount' ? canvas : null
  const handler = new GestureHandler()
  handler.attach(canvas)
  t.after(() => handler.detach())
  const gestures = []
  canvas.addEventListener('gesturestart', e => gestures.push(e.detail.type))
  const point = (identifier, x) => ({ identifier, target: canvas, clientX: x, screenX: x, clientY: 10, screenY: 10 })
  function send (type, touches, changedTouches = touches) {
    const props = { touches, changedTouches }
    if (!fire(type, props)) canvas.dispatchEvent(Object.assign(new Event(type), props))
  }
  const start = [point(1, 150), point(2, 350)]
  const end = [point(1, 90), point(2, 410)]
  send('touchstart', start)
  send('touchmove', end)
  send('touchend', [], end)
  assert.deepEqual(gestures, ['pinch'])
  assert.equal(zoom(), 1)
})
