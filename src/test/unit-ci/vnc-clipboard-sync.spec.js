const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')

let VncClipboardSync, local, sent, rfb, el, sync

// what noVNC sees: its own listeners sit on the canvas inside the wrapper
function fire (type, init = {}) {
  el.dispatchEvent(Object.assign(new Event(type), init))
}

beforeEach(async () => {
  ({ VncClipboardSync } = await import('../../client/components/vnc/clipboard-sync.js'))
  local = 'from local'
  sent = []
  rfb = { viewOnly: false, clipboardPasteFrom: text => sent.push(text) }
  el = new EventTarget()
  sync = new VncClipboardSync({
    read: () => local,
    write: text => { local = text },
    getRfb: () => rfb
  })
  sync.attach(el)
})

test('a click sends the local clipboard once', () => {
  fire('mousedown')
  fire('mousedown')
  assert.deepEqual(sent, ['from local'])
})

test('sends the same text again after a reconnect', () => {
  fire('mousedown')
  sync.detach()
  const second = []
  rfb = { viewOnly: false, clipboardPasteFrom: text => second.push(text) }
  sync.attach(el)
  fire('mousedown')
  assert.deepEqual(second, ['from local'])
})

test('sends text copied since the last click before a keyboard paste', () => {
  fire('mousedown')
  for (const key of ['Control', 'Meta', 'Insert']) {
    local = 'copied before ' + key
    fire('keydown', { key })
    assert.equal(sent.at(-1), local)
  }
  assert.equal(sent.length, 4)
})

test('typing and held keys do not read the clipboard', () => {
  sync.read = () => assert.fail('clipboard was read')
  fire('keydown', { key: 'a' })
  fire('keydown', { key: 'Shift' })
  fire('keydown', { key: 'Control', repeat: true })
})

test('tries again when sending failed', () => {
  const { clipboardPasteFrom } = rfb
  rfb.clipboardPasteFrom = () => { throw new Error('socket closed') }
  fire('mousedown')
  rfb.clipboardPasteFrom = clipboardPasteFrom
  fire('mousedown')
  assert.deepEqual(sent, ['from local'])
})

test('does not send text back that came from the server', () => {
  sync.receive('from remote')
  assert.equal(local, 'from remote')
  fire('mousedown')
  fire('keydown', { key: 'Control' })
  assert.deepEqual(sent, [])
})

test('sends nothing when view only or detached', () => {
  rfb.viewOnly = true
  fire('mousedown')
  rfb.viewOnly = false
  sync.detach()
  fire('mousedown')
  fire('keydown', { key: 'Control' })
  assert.deepEqual(sent, [])
})
