const { before, test } = require('node:test')
const assert = require('node:assert/strict')

let createRdpInput

before(async () => {
  const mod = await import('../../client/components/rdp/rdp-input.ts')
  createRdpInput = mod.createRdpInput
})

const ironRdp = {
  DeviceEvent: {
    keyPressed: code => ['press', code],
    keyReleased: code => ['release', code],
    mouseMove: (x, y) => ['move', x, y],
    mouseButtonPressed: button => ['down', button],
    mouseButtonReleased: button => ['up', button],
    wheelRotations: (...args) => ['wheel', ...args]
  },
  InputTransaction: class {
    addEvent (event) {
      this.event = event
    }
  }
}

function makeCanvas () {
  return Object.assign(new EventTarget(), {
    width: 160,
    height: 90,
    getBoundingClientRect: () => ({ width: 320, height: 220, left: 10, top: 20 }),
    focus () { this.fire('focus') },
    fire (type, props) {
      const event = Object.assign(new Event(type, { cancelable: true }), props)
      this.dispatchEvent(event)
      return event
    }
  })
}

function setup (t) {
  const frames = []
  const cancelled = []
  global.window = {
    requestAnimationFrame: fn => frames.push(fn) - 1,
    cancelAnimationFrame: id => cancelled.push(id)
  }
  const sent = []
  const calls = []
  const state = { session: { applyInputs: tx => sent.push(tx.event) }, swap: false }
  const input = createRdpInput({
    getSession: () => state.session,
    getIronRdp: () => ironRdp,
    swapCtrlCmd: () => state.swap,
    syncMenuShortcuts: () => calls.push('menu'),
    syncClipboard: () => calls.push('clipboard'),
    onError: message => calls.push(message)
  })
  const canvas = makeCanvas()
  input.setCanvas(canvas)
  t.after(() => {
    input.setCanvas(null)
    delete global.window
  })
  return { input, canvas, frames, cancelled, sent, calls, state }
}

test('RDP consumes keys and applies the current modifier preference without rebinding', t => {
  const { canvas, sent, state } = setup(t)
  const unknown = canvas.fire('keydown', { code: 'Unknown' })
  assert.equal(unknown.defaultPrevented, true)
  assert.equal(unknown.cancelBubble, true)
  canvas.fire('keydown', { code: '' })
  canvas.fire('keydown', { code: 'MetaLeft' })
  canvas.fire('keyup', { code: 'MetaLeft' })
  state.swap = true
  canvas.fire('keydown', { code: 'MetaLeft' })
  canvas.fire('keyup', { code: 'MetaLeft' })
  assert.deepEqual(sent, [
    ['press', 0], ['press', 0xE05B], ['release', 0xE05B],
    ['press', 0x1D], ['release', 0x1D]
  ])
})

test('RDP maps letterboxed moves once per frame and flushes before both button transitions', t => {
  const { canvas, frames, cancelled, sent, calls } = setup(t)
  canvas.fire('mousemove', { clientX: 10, clientY: 40 })
  canvas.fire('mousemove', { clientX: 90, clientY: 120 })
  assert.equal(frames.length, 1)
  assert.deepEqual(sent, [])
  frames[0]()
  canvas.fire('mousemove', { clientX: 210, clientY: 160 })
  canvas.fire('mousedown', { button: 2 })
  canvas.fire('mousemove', { clientX: 330, clientY: 230 })
  canvas.fire('mouseup', { button: 2 })
  assert.deepEqual(cancelled, [1, 2])
  assert.deepEqual(sent, [
    ['move', 40, 40], ['move', 100, 60], ['down', 2],
    ['move', 159, 89], ['up', 2]
  ])
  canvas.fire('blur')
  assert.deepEqual(calls, ['menu', 'clipboard', 'menu'])
})

test('RDP consumes the context menu and sends separate vertical and horizontal wheel rotations', t => {
  const { canvas, sent } = setup(t)
  assert.equal(canvas.fire('contextmenu').defaultPrevented, true)
  assert.equal(canvas.fire('wheel', { deltaY: 120, deltaX: -10 }).defaultPrevented, true)
  canvas.fire('wheel', { deltaY: 0, deltaX: 0 })
  assert.deepEqual(sent, [['wheel', true, -1, 1], ['wheel', false, 1, 1]])
})

test('a cancelled RDP frame cannot flush input for a reconnected session on the same canvas', t => {
  const { input, canvas, state, frames, cancelled, sent } = setup(t)
  canvas.fire('mousemove', { clientX: 10, clientY: 40 })
  input.cancelPendingMove()
  state.session = null
  canvas.fire('keydown', { code: 'KeyC' })
  canvas.fire('mousemove', { clientX: 100, clientY: 80 })
  assert.deepEqual(cancelled, [0])
  assert.equal(frames.length, 1)

  const next = []
  state.session = { applyInputs: tx => next.push(tx.event) }
  canvas.fire('mousemove', { clientX: 90, clientY: 120 })
  frames[0]()
  assert.deepEqual(next, [])
  frames[1]()
  canvas.fire('keydown', { code: 'KeyC' })
  assert.deepEqual(next, [['move', 40, 40], ['press', 0x2E]])
  assert.deepEqual(sent, [])
})

test('detaching an RDP canvas drops pending input, releases menu shortcuts and removes listeners', t => {
  const { input, canvas, calls, sent, cancelled, frames } = setup(t)
  canvas.fire('mousemove', { clientX: 90, clientY: 120 })
  input.setCanvas(null)
  assert.equal(input.canvas, null)
  assert.deepEqual(cancelled, [0])
  const next = makeCanvas()
  input.setCanvas(next)
  input.setCanvas(next)
  frames[0]()
  canvas.fire('focus')
  assert.equal(canvas.fire('keydown', { code: 'KeyC' }).defaultPrevented, false)
  next.fire('focus')
  next.fire('keydown', { code: 'KeyV' })
  assert.deepEqual(calls, ['menu', 'menu', 'clipboard'])
  assert.deepEqual(sent, [['press', 0x2F]])
})

test('RDP reports input failures except high frequency mouse moves', t => {
  const { state, canvas, frames, calls } = setup(t)
  state.session.applyInputs = () => { throw new Error('closed') }
  canvas.fire('mousemove', { clientX: 90, clientY: 120 })
  frames[0]()
  canvas.fire('keyup', { code: 'KeyA' })
  canvas.fire('mouseup', { button: 0 })
  canvas.fire('wheel', { deltaX: 1, deltaY: 1 })
  assert.deepEqual(calls, ['Key release error: closed', 'Mouse up error: closed', 'Wheel error: closed'])
})
