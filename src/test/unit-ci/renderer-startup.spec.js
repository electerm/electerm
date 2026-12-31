const { test } = require('node:test')
const { registerHooks } = require('node:module')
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
  store.loadFontList = () => {
    calls.push('fonts')
    return new Promise(() => {})
  }
  store.listWidgets = async () => { throw new Error('widget failure') }
  scheduleStartupTasks(store)
  pending.shift()()
  assert.deepEqual(calls, [])
  pending.shift()()
  await Promise.resolve()
  assert.deepEqual(calls, ['fonts'])
  while (pending.length) {
    pending.shift()()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.deepEqual(calls, ['fonts', 'widget failure', 'auto'])
})

test('concurrent terminals wait for the stylesheet even when xterm JS is ready', async t => {
  const css = Promise.withResolvers()
  const js = Promise.withResolvers()
  global.window = { css: css.promise, jsReady: js.resolve }
  t.after(() => { delete global.window })
  const hook = registerHooks({
    resolve (specifier, context, next) {
      if (specifier === '@xterm/xterm') {
        return { shortCircuit: true, url: 'data:text/javascript,export class Terminal {} window.jsReady()' }
      }
      if (specifier === '@xterm/xterm/css/xterm.css') {
        return { shortCircuit: true, url: 'data:text/javascript,await window.css' }
      }
      return next(specifier, context)
    }
  })
  t.after(() => hook.deregister())
  const { loadTerminal } = await import('../../client/components/terminal/xterm-loader.js')
  const first = loadTerminal()
  await js.promise
  const second = loadTerminal()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(window.xtermAddons.Terminal, undefined)
  css.resolve()
  const Terminal = await first
  assert.equal(typeof Terminal, 'function')
  assert.equal(await second, Terminal)
  assert.equal(window.xtermAddons.Terminal, Terminal)
})

test('only default desktop terminals preload xterm and still handle failed imports at mount', async t => {
  global.window = { et: {}, xtermAddons: {} }
  t.after(() => { delete global.window })
  const requests = []
  const exports = {
    '@xterm/xterm': 'Terminal',
    '@xterm/xterm/css/xterm.css': null,
    '@xterm/addon-fit': 'FitAddon',
    '@xterm/addon-serialize': 'SerializeAddon',
    '@xterm/addon-search': 'SearchAddon',
    '@xterm/addon-ligatures': 'LigaturesAddon',
    '@xterm/addon-unicode11': 'Unicode11Addon'
  }
  const hook = registerHooks({
    resolve (specifier, context, next) {
      if (!specifier.startsWith('@xterm/')) return next(specifier, context)
      requests.push(specifier)
      if (specifier === '@xterm/addon-attach') throw new Error('attach unavailable')
      const code = exports[specifier] ? `export class ${exports[specifier]} {}` : ''
      return { shortCircuit: true, url: 'data:text/javascript,' + code }
    }
  })
  t.after(() => hook.deregister())
  const { preloadDefaultTerminal, loadAttachAddon, loadTerminalDependencies } = await import('../../client/components/terminal/xterm-loader.js')
  const store = { hasNodePty: true, _config: { initDefaultTabOnStart: true } }
  window.et.isWebApp = true
  await preloadDefaultTerminal(store)
  window.et.isWebApp = false
  await preloadDefaultTerminal({ ...store, hasNodePty: false })
  for (const options of [
    { initDefaultTabOnStart: false },
    { restoreSessionOnStart: true },
    { onStartSessions: 'workspace' },
    { onStartSessions: ['bookmark'] }
  ]) {
    await preloadDefaultTerminal({ ...store, _config: { ...store._config, ...options } })
  }
  assert.deepEqual(requests, [])
  await preloadDefaultTerminal(store)
  assert.deepEqual(requests.sort(), [...Object.keys(exports), '@xterm/addon-attach'].sort())
  requests.length = 0
  const constructors = await loadTerminalDependencies()
  assert.deepEqual(constructors.map(C => C && C.name), [
    'Terminal', 'FitAddon', 'SerializeAddon', 'SearchAddon', 'LigaturesAddon', 'Unicode11Addon', null
  ])
  assert.deepEqual(requests, [])
  await assert.rejects(loadAttachAddon, /attach unavailable/)
})

test('timer fallback leaves iTerm themes unloaded and respects disabled updates', async t => {
  const { scheduleStartupTasks } = await import('../../client/store/startup-tasks.js')
  const { pending, calls, store } = setup(t)
  scheduleStartupTasks(store)
  store.config.checkUpdateOnStart = false
  assert.deepEqual(calls, [])
  while (pending.length) pending.shift()()
  await Promise.resolve()
  assert.deepEqual(calls, ['fonts', 'widgets'])
})

test('desktop starts authorized reads once and invalidates snapshots changed before handoff', async () => {
  const { preloadDesktopProfile } = await import('../../client/entry/desktop-startup.js')
  const calls = []
  let notify
  const pre = {
    ipcOnEvent (event, cb) {
      calls.push(event)
      notify = name => cb(null, name)
    },
    async runGlobalAsync (name, names) {
      calls.push(name)
      if (name === 'loadInitData') {
        assert.ok(names.includes('addressBookmarksLocal'))
        notify('bookmarks')
        throw new Error('read failure')
      }
      return name
    }
  }
  const et = { openCommonChannel: () => {} }
  preloadDesktopProfile({ et: {}, pre })
  preloadDesktopProfile({ et: { ...et, isWebApp: true }, pre })
  preloadDesktopProfile({ et, pre: { ...pre, requireAuth: true } })
  assert.deepEqual(calls, [])
  preloadDesktopProfile({ et, pre })
  assert.deepEqual(calls, ['profile-change', 'init', 'loadInitData', 'windowStorage'])
  notify('config')
  notify('bookmarks')
  await new Promise(resolve => setImmediate(resolve))
  const { subscribe, init, tables, storage } = et.desktopStartup
  assert.equal(await init, 'init')
  assert.equal(await storage, 'windowStorage')
  await assert.rejects(tables, /read failure/)
  const changed = []
  subscribe(name => changed.push(name))
  assert.equal(et.desktopStartup.refreshConfig, true)
  assert.equal(et.desktopStartup.tables, null)
  notify('history')
  assert.deepEqual(changed, ['history'])
})
