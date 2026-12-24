const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')

let VncClipboardSync, local, sent, rfb, el, sync, reads

function fire (type, init = {}) {
  el.dispatchEvent(Object.assign(new Event(type), init))
}

beforeEach(async () => {
  ({ VncClipboardSync } = await import('../../client/components/vnc/clipboard-sync.js'))
  local = 'from local'
  reads = 0
  sent = []
  rfb = { viewOnly: false, clipboardPasteFrom: text => sent.push(text) }
  el = new EventTarget()
  sync = new VncClipboardSync({
    isMac: false,
    read: () => {
      reads++
      return local
    },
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
  for (const shortcut of [
    { key: 'v', ctrlKey: true },
    { key: 'V', ctrlKey: true, shiftKey: true },
    { key: 'Insert', shiftKey: true }
  ]) {
    local = 'copied before ' + JSON.stringify(shortcut)
    fire('keydown', shortcut)
    assert.equal(sent.at(-1), local)
  }
  assert.equal(sent.length, 4)
})

test('Meta+V is a paste shortcut only on macOS', () => {
  fire('keydown', { key: 'v', metaKey: true })
  assert.equal(reads, 0)
  sync.isMac = true
  fire('keydown', { key: 'Meta', metaKey: true })
  fire('keydown', { key: 'c', metaKey: true })
  assert.equal(reads, 0)
  fire('keydown', { key: 'v', metaKey: true })
  assert.deepEqual(sent, ['from local'])
})

test('modifiers, unrelated shortcuts, composition and repeats never read the clipboard', () => {
  for (const event of [
    { key: 'Control', ctrlKey: true },
    { key: 'Meta', metaKey: true },
    { key: 'Shift', shiftKey: true },
    { key: 'Insert' },
    { key: 'Insert', ctrlKey: true },
    { key: 'Insert', ctrlKey: true, shiftKey: true },
    { key: 'c', ctrlKey: true },
    { key: 'м', code: 'KeyV', ctrlKey: true },
    { key: 'v' },
    { key: 'v', ctrlKey: true, altKey: true },
    { key: 'v', ctrlKey: true, getModifierState: key => key === 'AltGraph' },
    { key: 'v', ctrlKey: true, metaKey: true },
    { key: 'v', ctrlKey: true, repeat: true },
    { key: 'v', ctrlKey: true, isComposing: true }
  ]) {
    fire('keydown', event)
    assert.equal(reads, 0, JSON.stringify(event))
  }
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
  fire('keydown', { key: 'v', ctrlKey: true })
  assert.deepEqual(sent, [])
})

test('sends nothing when view only or detached', () => {
  rfb.viewOnly = true
  fire('mousedown')
  fire('keydown', { key: 'v', ctrlKey: true })
  rfb.viewOnly = false
  sync.detach()
  fire('mousedown')
  fire('keydown', { key: 'v', ctrlKey: true })
  assert.equal(reads, 0)
  assert.deepEqual(sent, [])
})
