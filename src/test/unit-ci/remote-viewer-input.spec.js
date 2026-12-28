const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRemoteInput } = require('../../app/lib/remote-input')

async function keyboard (t, swapCtrlCmd = false, platform = 'win32') {
  global.window = Object.assign(new EventTarget(), {
    et: { isMac: true }, AbortController, cancelAnimationFrame () {}
  })
  const { bindViewerInput } = await import('../../client/components/electerm-remote/viewer-input.js')
  const calls = []
  const robot = {
    setMouseDelay () {},
    setKeyboardDelay () {},
    updateScreenMetrics () {},
    keyToggle: (name, action, flags = []) => calls.push([name, action, ...flags])
  }
  const input = createRemoteInput(robot, { x: 0, y: 0, width: 100, height: 100 }, platform)
  const detach = bindViewerInput(window, { send: input.handle, setFocus () {} }, swapCtrlCmd)
  t.after(() => {
    detach()
    delete global.window
  })
  const key = (code, down, flags) => {
    const event = new Event(down ? 'keydown' : 'keyup', { cancelable: true })
    window.dispatchEvent(Object.assign(event, { code, ...flags }))
    assert.ok(event.defaultPrevented)
  }
  return { calls, key }
}

test('Ctrl+C recovers a modifier held before focus, including right-side release and lost keyup', async t => {
  const { key, calls } = await keyboard(t)
  key('KeyC', true, { ctrlKey: true })
  key('KeyC', false, { ctrlKey: true })
  key('ControlRight', false, { ctrlKey: false })
  assert.deepEqual(calls.splice(0), [
    ['control', 'down'], ['c', 'down'], ['c', 'up'], ['control', 'up']
  ])
  key('ControlRight', true, { ctrlKey: true })
  key('KeyC', true, { ctrlKey: true })
  key('KeyC', false, { ctrlKey: true })
  key('KeyA', true, { ctrlKey: false })
  assert.deepEqual(calls, [
    ['right_control', 'down'], ['c', 'down'], ['c', 'up'], ['right_control', 'up'], ['a', 'down']
  ])
})

test('swapped right Command forwards Ctrl+C and recovers the missing macOS C release', async t => {
  const { key, calls } = await keyboard(t, true)
  key('MetaRight', true, { metaKey: true })
  key('KeyC', true, { metaKey: true })
  key('MetaRight', false, { metaKey: false })
  assert.deepEqual(calls, [
    ['right_control', 'down'], ['c', 'down'], ['right_control', 'up'], ['c', 'up']
  ])
})

test('swapped Ctrl+Shift+C sets Command and Shift flags on macOS and clears them on blur', async t => {
  const { key, calls } = await keyboard(t, true, 'darwin')
  key('ControlLeft', true, { ctrlKey: true })
  key('ShiftRight', true, { ctrlKey: true, shiftKey: true })
  key('KeyC', true, { ctrlKey: true, shiftKey: true })
  window.dispatchEvent(new Event('blur'))
  key('KeyC', true, { ctrlKey: true })
  assert.deepEqual(calls, [
    ['command', 'down'], ['shift', 'down'], ['c', 'down', 'command', 'shift'],
    ['c', 'up'], ['shift', 'up'], ['command', 'up'],
    ['command', 'down'], ['c', 'down', 'command']
  ])
})

test('pointer cancellation releases held input but keeps keyboard focus until blur', async t => {
  global.window = Object.assign(new EventTarget(), {
    et: { isMac: true }, AbortController, cancelAnimationFrame () {}
  })
  t.after(() => { delete global.window })
  const { bindViewerInput } = await import('../../client/components/electerm-remote/viewer-input.js')
  const video = window
  const sent = []
  const focus = []
  const detach = bindViewerInput(video, { send: data => sent.push(data), setFocus: active => focus.push(active) })
  video.dispatchEvent(new Event('focus'))
  video.dispatchEvent(new Event('pointercancel'))
  assert.deepEqual(sent, [{ type: 'release' }])
  assert.deepEqual(focus, [true])
  video.dispatchEvent(Object.assign(new Event('keydown'), { key: 'r', code: 'KeyR' }))
  assert.deepEqual(sent.at(-1), { type: 'key', code: 'KeyR', down: true })
  video.dispatchEvent(new Event('blur'))
  assert.deepEqual(focus, [true, false])
  assert.deepEqual(sent.at(-1), { type: 'release' })
  detach()
})

test('Command keyup recovers missing keyups without breaking Shift or a drag', async t => {
  global.window = Object.assign(new EventTarget(), {
    et: { isMac: true }, AbortController, cancelAnimationFrame () {}
  })
  t.after(() => { delete global.window })
  const { bindViewerInput } = await import('../../client/components/electerm-remote/viewer-input.js')
  const video = Object.assign(window, {
    videoWidth: 100,
    videoHeight: 100,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    focus () {}
  })
  const sent = []
  const detach = bindViewerInput(video, { send: data => sent.push(data), setFocus () {} })
  const emit = (type, data) => video.dispatchEvent(Object.assign(new Event(type), data))
  emit('mousedown', { button: 0, clientX: 1, clientY: 1 })
  emit('keydown', { key: 'Shift', code: 'ShiftLeft' })
  emit('keydown', { key: 'Meta', code: 'MetaLeft', metaKey: true })
  emit('keydown', { key: 'A', code: 'KeyA', metaKey: true })
  sent.length = 0
  emit('keyup', { key: 'Meta', code: 'MetaLeft', metaKey: false })
  assert.deepEqual(sent, [
    { type: 'key', code: 'MetaLeft', down: false },
    { type: 'key', code: 'KeyA', down: false }
  ])
  emit('mouseup', { button: 0, clientX: 2, clientY: 2 })
  assert.equal(sent.at(-1).type, 'button')
  assert.equal(sent.at(-1).down, false)
  detach()
  assert.deepEqual(sent.at(-1), { type: 'release' })
})
