const { before, afterEach, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

let clipboard, drop, icons
before(async () => {
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === './fs' && context.parentURL?.endsWith('/common/icon-assets.ts')) {
        return { url: 'data:text/javascript,export default {}', shortCircuit: true }
      }
      if (name === '../components/common/message') {
        return { url: 'data:text/javascript,export default {}', shortCircuit: true }
      }
      if (/\/common\/(file-drop-utils|icon-assets)\.ts$/.test(context.parentURL)) return resolveClientImport(name, context, next)
      return next(name, context)
    }
  })
  try {
    clipboard = await import('../../client/common/clipboard.ts')
    drop = await import('../../client/common/file-drop-utils.ts')
    icons = await import('../../client/common/icon-assets.ts')
  } finally {
    hook.deregister()
  }
})
afterEach(() => { delete global.window })

test('a failed host clipboard read leaves file paste unavailable', () => {
  global.window = { pre: { readClipboard: () => null } }
  assert.equal(clipboard.hasFileInClipboardText(), false)
  assert.equal(clipboard.hasFileInClipboardText(null), false)
  assert.equal(clipboard.hasFileInClipboardText('/tmp/file'), true)
})

test('the paste menu and shortcut recognize known remote entries without parsing their names', () => {
  for (const text of ['remote:/srv/first\nsecond', 'remote:docs/file']) {
    global.window = { pre: { readClipboard: () => text }, store: {} }
    assert.equal(clipboard.hasFileInClipboardText(), false)
    window.store.copiedRemoteFiles = { text }
    assert.equal(clipboard.hasFileInClipboardText(), true)
    assert.equal(clipboard.hasFileInClipboardText(text + '-external'), false)
  }
})

test('a drop keeps valid files when a native path is unavailable', () => {
  global.window = {
    pre: { sep: '/' },
    api: { getPathForFile: file => file.name === 'missing' ? null : file.name && '/tmp/' + file.name }
  }
  const [file, extra] = drop.getDropFileList({ getData: () => '', files: [{ name: 'missing' }, { name: '' }, { name: 'ok.txt' }] })
  assert.equal(extra, undefined)
  assert.equal(file.path, '/tmp')
  assert.equal(file.name, 'ok.txt')
})

test('a host without file reads can still serve its icon directory', async () => {
  global.window = { et: { iconServePath: '/icons/', iconDir: '/data/icons' } }
  assert.equal(await icons.loadFileIcon('/outside/file.png'), '')
  assert.equal(await icons.loadFileIcon('/data/icons/file.png'), '/icons/file.png')
})

test('pane drops accept legacy rows and validate the complete selection before moving files', () => {
  const pane = text => drop.getDropFileList({ getData: () => text })
  const a = { type: 'remote', path: '/', name: 'a', tabId: 'one', size: 32 }
  const b = { ...a, name: 'b', isDirectory: true }
  assert.deepEqual(pane(JSON.stringify(a)), [a])
  assert.deepEqual(pane(JSON.stringify([a, b])), [a, b])
  assert.deepEqual(pane('{'), [])
  for (const row of [null, {}, { ...b, type: 'bad' }, { ...b, name: '' }, { ...b, path: 7 }]) {
    assert.deepEqual(pane(JSON.stringify([a, row])), [])
  }
})
