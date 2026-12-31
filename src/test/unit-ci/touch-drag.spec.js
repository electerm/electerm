const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

// Exercise the window listeners with a mutable WebKit-style touch and a
// separate hit target. Touch events keep targeting the original element.
async function fixture (t) {
  const { installTouchDrag } = await import('../../client/common/touch-drag.js')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  class Mouse extends Event {
    constructor (type, init) {
      super(type, init)
      for (const key of ['clientX', 'clientY', 'dataTransfer', 'relatedTarget']) {
        this[key] = init[key]
      }
    }
  }
  const state = {}
  global.window = Object.assign(new EventTarget(), {
    DragEvent: Mouse,
    MouseEvent: Mouse,
    DataTransfer: Map,
    requestAnimationFrame (callback) { state.frame = callback; return 1 },
    cancelAnimationFrame () { state.frame = null },
    getComputedStyle: el => el.style
  })
  const events = []
  const preview = { style: {}, remove () { this.removed = true } }
  function row (kind) {
    const el = Object.assign(new EventTarget(), {
      isConnected: true,
      innerText: kind,
      dataset: { touchDrag: kind },
      classList: { add () {}, remove () {} },
      contains: node => node === el,
      closest (selector) {
        if (selector === '[data-touch-menu]') return el.menu ? el : null
        if (selector === '[data-touch-drag]') return kind ? el : null
        return selector.includes(`="${kind}"`) ? el : null
      }
    })
    for (const type of ['contextmenu', 'dragstart', 'drag', 'dragenter', 'dragleave', 'dragover', 'drop', 'dragend']) {
      el.addEventListener(type, e => events.push(e))
    }
    return el
  }
  const source = row('file')
  source.menu = true
  const target = row('file')
  state.hit = target
  global.document = {
    elementFromPoint: () => state.hit,
    createElement: () => preview,
    body: { appendChild () {} }
  }
  const dispose = installTouchDrag()
  t.after(() => {
    dispose()
    delete global.document
    delete global.window
  })
  const finger = { identifier: 7, clientX: 15, clientY: 20 }
  function fire (type, el = source, touches = [finger]) {
    const e = new Event(type, { cancelable: true })
    Object.defineProperty(e, 'target', { value: el })
    e.touches = type === 'touchend' ? [] : touches
    e.changedTouches = [finger]
    window.dispatchEvent(e)
    return e.defaultPrevented
  }
  function hold () {
    fire('touchstart')
    t.mock.timers.tick(450)
  }
  function move (y) {
    finger.clientY = y
    return fire('touchmove')
  }
  return { source, target, row, state, events, fire, move, hold, preview, dispose }
}

describe('touch drag', () => {
  test('cancelling an in-document drag never detaches a desktop tab', async t => {
    const { endTabDrag } = await import('../../client/components/tabs/on-tab-drop.js')
    const { hold, move, fire, events } = await fixture(t)
    const detach = t.mock.fn()
    Object.assign(window, {
      screenX: 80,
      screenY: 100,
      outerWidth: 800,
      outerHeight: 600,
      et: { isWebApp: false },
      store: { moveTabToNewWindow: detach }
    })
    hold()
    move(65)
    fire('touchcancel')
    const { dataTransfer } = events.at(-1)
    Object.assign(dataTransfer, { clearData () {}, dropEffect: 'none' })
    const end = { dataTransfer, screenX: 0, screenY: 0 }
    endTabDrag(end, { id: 'tab' })
    assert.equal(detach.mock.callCount(), 0)
    endTabDrag({ ...end, dataTransfer: { ...dataTransfer } }, { id: 'tab' })
    assert.deepEqual(detach.mock.calls[0].arguments, ['tab', { x: 0, y: 0 }])
  })

  test('a tap, scrolling and a nested input retain their native behavior', async t => {
    const { fire, move, events, source } = await fixture(t)
    fire('touchstart')
    assert.equal(fire('touchend'), false)
    fire('touchstart')
    assert.equal(move(65), false)
    t.mock.timers.tick(600)
    assert.equal(fire('touchend'), false)
    const input = { closest: s => s.includes('input') ? input : source }
    fire('touchstart', input)
    t.mock.timers.tick(600)
    assert.equal(fire('touchend'), false)
    assert.deepEqual(events, [])
  })

  test('a stationary hold suppresses duplicate host menus and opens once at release', async t => {
    const { hold, move, fire, events } = await fixture(t)
    hold()
    assert.equal(fire('contextmenu'), true)
    move(24)
    assert.equal(fire('touchend'), true)
    assert.deepEqual(events.map(e => e.type), ['contextmenu'])
    assert.equal(events[0].clientY, 24)
    assert.equal(fire('contextmenu'), false)
  })

  test('a hold and slide preserves the initial point, drop coordinates and payload', async t => {
    const { source, target, hold, move, fire, events, preview } = await fixture(t)
    source.addEventListener('dragstart', e => e.dataTransfer.set('files', 'selection'))
    hold()
    assert.equal(move(65), true)
    move(89)
    assert.equal(fire('touchend'), true)
    assert.deepEqual(events.map(e => e.type), [
      'dragstart', 'drag', 'dragenter', 'dragover', 'dragover', 'drop', 'dragleave', 'dragend'
    ])
    assert.equal(events[0].clientY, 20)
    const drop = events.find(e => e.type === 'drop')
    assert.equal(drop.clientY, 89)
    assert.equal(drop.target, target)
    assert.equal(drop.dataTransfer.get('files'), 'selection')
    assert.equal(preview.removed, true)
  })

  for (const reason of ['touchcancel', 'blur', 'scroll', 'multitouch', 'unmount', 'new target', 'cleanup']) {
    test(reason + ' cancels a drag without a drop, click or menu', async t => {
      const { hold, move, fire, source, state, row, events, preview, dispose } = await fixture(t)
      hold()
      move(65)
      if (reason === 'multitouch') fire('touchstart', source, [{}, {}])
      else if (reason === 'unmount') source.isConnected = false
      else if (reason === 'new target') state.hit = row('file')
      else if (reason === 'cleanup') dispose()
      else fire(reason)
      fire('touchend')
      assert.deepEqual(events.map(e => e.type), [
        'dragstart', 'drag', 'dragenter', 'dragover', 'dragleave', 'dragend'
      ])
      assert.equal(preview.removed, true)
    })
  }

  test('edge scrolling updates a stationary drag and stops on release', async t => {
    const { hold, move, fire, state, source, target, row, events } = await fixture(t)
    const next = row('file')
    const list = {
      contains: node => node === source,
      scrollHeight: 500,
      clientHeight: 100,
      scrollTop: 0,
      scrollLeft: 0,
      style: { overflowY: 'auto' },
      getBoundingClientRect: () => ({ top: 0, bottom: 100 })
    }
    target.parentElement = list
    next.parentElement = list
    hold()
    move(97)
    state.frame()
    assert.ok(list.scrollTop > 0)
    fire('scroll', list)
    state.hit = next
    state.frame()
    fire('touchend')
    assert.equal(events.find(e => e.type === 'drop').target, next)
    assert.equal(state.frame, null)
  })

  test('cannot drop on the source or an unrelated kind of row', async t => {
    const { hold, move, fire, state, source, row, events } = await fixture(t)
    hold()
    state.hit = source
    move(65)
    state.hit = row('tab')
    move(90)
    fire('touchend')
    assert.deepEqual(events.map(e => e.type), ['dragstart', 'drag', 'dragend'])
  })
})
