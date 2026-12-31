const { test } = require('node:test')
const assert = require('node:assert/strict')

async function fixture (t, { mobile = true } = {}) {
  const vv = Object.assign(new EventTarget(), { width: 400, height: 800 })
  const store = { inActiveTerminal: true, shortcutBarVisible: false }
  global.window = Object.assign(new EventTarget(), {
    et: { isWebApp: mobile, isMobileApp: mobile },
    innerWidth: 400,
    innerHeight: 800,
    visualViewport: vv,
    store
  })
  global.document = new EventTarget()
  const { watchShortcutKeyboard } = await import('../../client/components/terminal/shortcut-bar-keyboard.js')
  let loads = 0
  const stop = watchShortcutKeyboard(() => { loads++ })
  t.after(() => {
    stop()
    delete global.window
    delete global.document
  })

  function focus (terminal) {
    // Node's EventTarget has no bubbling, so let document stand in for the
    // target of the focusin event.
    document.activeElement = document
    document.closest = selector => terminal && selector === '.term-wrap' ? document : null
    document.dispatchEvent(new Event('focusin'))
  }

  function touch () {
    document.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }))
  }

  function resize (height, width = 400) {
    Object.assign(vv, { height, width })
    vv.dispatchEvent(new Event('resize'))
  }

  return { store, focus, touch, resize, stop, loads: () => loads }
}

test('mobile form keyboards defer loading until focus moves to the terminal', async t => {
  const { store, focus, touch, resize, loads } = await fixture(t)
  store.inActiveTerminal = false
  touch()
  focus(false)
  resize(650)
  resize(500)
  assert.equal(loads(), 0)
  assert.equal(store.shortcutBarVisible, false)
  // The keyboard can stay open across focus changes with no new resize.
  store.inActiveTerminal = true
  focus(true)
  assert.equal(loads(), 1)
  assert.equal(store.shortcutBarVisible, true)
})

test('a mobile keyboard can change height after the touch grace period', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 })
  const { store, focus, touch, resize, loads } = await fixture(t)
  touch()
  focus(false)
  window.innerHeight = 520
  resize(520)
  t.mock.timers.tick(4000)
  window.innerHeight = 480
  resize(480)
  assert.equal(loads(), 0)
  focus(true)
  assert.equal(loads(), 1)
  assert.equal(store.shortcutBarVisible, true)
})

test('a form keyboard still covering the rotated screen is detected on terminal focus', async t => {
  const { focus, resize, loads, store } = await fixture(t)
  focus(false)
  resize(500)
  Object.assign(window, { innerWidth: 800, innerHeight: 400 })
  resize(220, 800)
  assert.equal(loads(), 0)
  focus(true)
  assert.equal(loads(), 1)
  assert.equal(store.shortcutBarVisible, true)
})

for (const dismissed of [false, true]) {
  test(`a layout-resizing keyboard ${dismissed ? 'dismissed after' : 'kept open through'} rotation before terminal focus`, async t => {
    const { focus, touch, resize, loads, store } = await fixture(t)
    touch()
    focus(false)
    window.innerHeight = 500
    resize(500)
    Object.assign(window, { innerWidth: 800, innerHeight: 220 })
    resize(220, 800)
    if (dismissed) {
      window.innerHeight = 400
      resize(400, 800)
    }
    assert.equal(loads(), 0)
    focus(true)
    assert.equal(loads(), dismissed ? 0 : 1)
    assert.equal(store.shortcutBarVisible, !dismissed)
  })
}

test('rotation with a dismissed keyboard and pinch zoom do not show the bar on focus', async t => {
  const { focus, resize, loads } = await fixture(t)
  focus(false)
  resize(500)
  Object.assign(window, { innerWidth: 800, innerHeight: 400 })
  resize(400, 800)
  focus(true)
  assert.equal(loads(), 0)
  focus(false)
  window.visualViewport.scale = 2
  resize(200, 400)
  focus(true)
  assert.equal(loads(), 0)
})

test('mobile search over an active terminal neither loads the bar nor leaves a stale keyboard signal', async t => {
  const { store, focus, touch, resize, loads } = await fixture(t)
  touch()
  focus(false)
  window.innerHeight = 520
  resize(520)
  assert.equal(loads(), 0)
  window.innerHeight = 800
  resize(800)
  focus(true)
  assert.equal(loads(), 0)
  touch()
  window.innerHeight = 520
  resize(520)
  assert.equal(loads(), 1)
  assert.equal(store.shortcutBarVisible, true)
})

test('mobile terminal detects overlay keyboards, ignores rotation and detaches after activation', async t => {
  const { focus, resize, stop, loads } = await fixture(t)
  focus(true)
  resize(400, 800)
  resize(740)
  assert.equal(loads(), 0)
  resize(520)
  assert.equal(loads(), 1)
  stop()
  resize(510)
  assert.equal(loads(), 1)
})

test('desktop still accepts a touch resize without a focused terminal and ignores mouse resize', async t => {
  const { resize, touch, loads } = await fixture(t, { mobile: false })
  window.innerHeight = 540
  resize(540)
  assert.equal(loads(), 0)
  touch()
  resize(520)
  assert.equal(loads(), 1)
})

test('resuming the mobile bar samples an already shifted viewport and stops tracking when hidden', async t => {
  const { resize, stop } = await fixture(t)
  stop()
  const { watchShortcutOffset } = await import('../../client/components/terminal/shortcut-bar-keyboard.js')
  const vv = window.visualViewport
  Object.assign(vv, { offsetTop: 35, height: 500 })
  const offsets = []
  const hide = watchShortcutOffset(offset => offsets.push(offset))
  assert.deepEqual(offsets, [265])
  vv.offsetTop = 55
  vv.dispatchEvent(new Event('scroll'))
  assert.deepEqual(offsets, [265, 245])
  hide()
  resize(620)
  vv.dispatchEvent(new Event('scroll'))
  window.dispatchEvent(new Event('resize'))
  assert.deepEqual(offsets, [265, 245])
})

test('resuming the mobile bar after a pinch does not reserve space for zoom', async t => {
  const { stop, resize } = await fixture(t)
  stop()
  const { watchShortcutOffset } = await import('../../client/components/terminal/shortcut-bar-keyboard.js')
  const vv = window.visualViewport
  const offsets = []
  const show = () => watchShortcutOffset(offset => offsets.push(offset))
  vv.offsetTop = 0
  const hide = show()
  hide()
  Object.assign(vv, { scale: 2, width: 200, height: 400, offsetTop: 30 })
  const hideAgain = show()
  assert.deepEqual(offsets, [0, 0])
  vv.offsetTop = 0
  vv.dispatchEvent(new Event('scroll'))
  assert.equal(offsets.at(-1), 0)
  Object.assign(vv, { scale: 1, offsetTop: 35 })
  resize(500)
  assert.equal(offsets.at(-1), 265)
  hideAgain()
})
