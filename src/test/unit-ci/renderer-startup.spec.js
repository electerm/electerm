const { test } = require('node:test')
const assert = require('node:assert/strict')
const rendererAssets = require('../../build/bin/renderer-assets')

test('preload only static renderer imports, with shared styles before the entry styles', () => {
  const manifest = {
    'src/client/entry/basic.js': { file: 'basic.js', css: ['basic.css'] },
    'src/client/entry/electerm.jsx': {
      file: 'electerm.js',
      imports: ['shared', 'icons'],
      dynamicImports: ['editor'],
      css: ['shared.css', 'main.css']
    },
    shared: { file: 'shared.js', imports: ['icons'], css: ['shared.css'] },
    icons: { file: 'icons.js', imports: ['shared'] },
    editor: { file: 'editor.js', css: ['editor.css'] },
    'src/client/entry/worker.js': { file: 'worker.js' }
  }
  assert.deepEqual(rendererAssets(manifest), {
    preloadChunks: ['basic.js', 'electerm.js', 'shared.js', 'icons.js'],
    styles: ['basic.css', 'shared.css', 'main.css']
  })
  delete manifest.icons
  assert.throws(() => rendererAssets(manifest), /missing renderer chunk.*icons/i)
})

function setup (t) {
  const pending = []
  const calls = []
  global.window = { setTimeout: fn => pending.push(fn) }
  t.after(() => { delete global.window })
  const store = {
    config: { checkUpdateOnStart: true },
    upgradeInfo: {},
    fetchItermThemes: () => calls.push('themes'),
    loadFontList: () => calls.push('fonts'),
    listWidgets: () => calls.push('widgets'),
    onCheckUpdate: manual => calls.push(manual ? 'manual' : 'auto'),
    onError: err => calls.push(err.message)
  }
  return { pending, calls, store }
}

test('idle startup work is staggered and a slow or failed job cannot block others', async t => {
  const { scheduleStartupTasks } = await import('../../client/store/startup-tasks.js')
  const { pending, calls, store } = setup(t)
  window.requestIdleCallback = (fn, options) => {
    assert.ok(options.timeout > 0)
    pending.push(fn)
  }
  store.loadFontList = () => new Promise(() => {})
  store.listWidgets = async () => { throw new Error('widget failure') }
  scheduleStartupTasks(store, false)
  pending.shift()()
  assert.deepEqual(calls, [])
  pending.shift()()
  await Promise.resolve()
  assert.deepEqual(calls, ['themes'])
  while (pending.length) {
    pending.shift()()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.deepEqual(calls, ['themes', 'widget failure', 'auto'])
})

test('timer fallback skips already loaded iTerm themes and respects disabled updates', async t => {
  const { scheduleStartupTasks } = await import('../../client/store/startup-tasks.js')
  const { pending, calls, store } = setup(t)
  scheduleStartupTasks(store, true)
  store.config.checkUpdateOnStart = false
  assert.deepEqual(calls, [])
  while (pending.length) pending.shift()()
  await Promise.resolve()
  assert.deepEqual(calls, ['fonts', 'widgets'])
})
