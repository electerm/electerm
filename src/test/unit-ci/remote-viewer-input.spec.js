const { test } = require('node:test')
const assert = require('node:assert/strict')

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
