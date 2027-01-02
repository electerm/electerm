const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join } = require('node:path')
const { pathToFileURL } = require('node:url')
const patchNovnc = require('../../build/bin/patch-novnc')

const dir = fs.mkdtempSync(join(tmpdir(), 'novnc-display-'))
const novnc = join(dir, '@novnc/novnc')
const file = join(novnc, 'core/display.js')
let Display

before(async () => {
  // Also exercise installs made with --ignore-scripts without modifying them.
  fs.cpSync(join(dirname(require.resolve('@novnc/novnc')), '..'), novnc, { recursive: true })
  patchNovnc(dir)
  global.window = {}
  Display = (await import(pathToFileURL(file))).default
})

after(() => {
  delete global.window
  fs.rmSync(dir, { recursive: true, force: true })
})

function displayWith (t, context) {
  const canvas = { width: 8, height: 8, getContext: () => context }
  global.document = { createElement: () => canvas }
  t.after(() => {
    delete global.document
    delete global.createImageBitmap
    delete global.Image
  })
  return new Display(canvas)
}

test('reinstalling leaves the patched module and Vite cache intact', () => {
  const patched = fs.readFileSync(file)
  const cache = join(dir, '.vite/deps/_metadata.json')
  fs.mkdirSync(dirname(cache), { recursive: true })
  fs.writeFileSync(cache, '{}')
  patchNovnc(dir)
  assert.deepEqual(fs.readFileSync(file), patched)
  assert.ok(fs.existsSync(cache))
})

test('JPEG tiles snapshot the receive buffer and draw and close in render queue order', async t => {
  const events = []
  const display = displayWith(t, {
    drawImage: (img, x, y) => events.push([img.id, x, y]),
    fillRect: () => events.push('fill')
  })
  const pending = []
  global.createImageBitmap = blob => new Promise(resolve => pending.push({ blob, resolve }))
  const bitmap = id => ({ id, width: 2, height: 2, close: () => events.push('close ' + id) })
  const bytes = new Uint8Array([0, 1, 2, 3])
  display.imageRect(1, 2, 2, 2, 'image/jpeg', bytes.subarray(1, 3))
  display.fillRect(0, 0, 1, 1, [0, 0, 0])
  display.imageRect(3, 4, 2, 2, 'image/jpeg', bytes)
  const flushed = display.flush()
  bytes.fill(0)
  assert.equal(pending[0].blob.type, 'image/jpeg')
  assert.deepEqual(new Uint8Array(await pending[0].blob.arrayBuffer()), new Uint8Array([1, 2]))
  pending[1].resolve(bitmap(2))
  await Promise.resolve()
  assert.deepEqual(events, [])
  pending[0].resolve(bitmap(1))
  await flushed
  assert.deepEqual(events, [[1, 1, 2], 'close 1', 'fill', [2, 3, 4], 'close 2'])
  assert.equal(display.pending(), false)
})

test('failed decodes, wrong dimensions and drawing errors release tiles and allow flush', async t => {
  const events = []
  const display = displayWith(t, {
    drawImage (img) {
      events.push('draw ' + img.id)
      if (img.id === 2) throw new Error('draw failed')
    }
  })
  let next = 0
  global.createImageBitmap = async () => {
    const id = next++
    if (id === 0) throw new Error('decode failed')
    return { id, width: id === 1 ? 9 : 2, height: 2, close: () => events.push('close ' + id) }
  }
  for (let i = 0; i < 4; i++) display.imageRect(0, 0, 2, 2, 'image/jpeg', new Uint8Array(1))
  await display.flush()
  assert.deepEqual(events, ['close 1', 'draw 2', 'close 2', 'draw 3', 'close 3'])
  assert.equal(display.pending(), false)
})

test('empty tiles are ignored and PNG or unsupported JPEG use the original Image path', t => {
  const sources = []
  const display = displayWith(t, { drawImage: img => sources.push(img.src) })
  global.Image = class {
    complete = true
    width = 1
    height = 1
  }
  const bytes = new Uint8Array([1])
  global.createImageBitmap = t.mock.fn()
  display.imageRect(0, 0, 0, 1, 'image/jpeg', bytes)
  display.imageRect(0, 0, 1, 1, 'image/png', bytes)
  assert.equal(global.createImageBitmap.mock.callCount(), 0)
  delete global.createImageBitmap
  display.imageRect(0, 0, 1, 1, 'image/jpeg', bytes)
  assert.deepEqual(sources, ['data: image/png;base64,AQ==', 'data: image/jpeg;base64,AQ=='])
})
