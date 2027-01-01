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
  const { preloadDefaultTerminal, loadAttachAddon, loadTerminalDependencies } = await import('../../client/components/terminal/xterm-loader.js?default-tab')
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

test('a failed speculative stylesheet load still reaches the first terminal', async t => {
  global.window = { et: {} }
  t.after(() => { delete global.window })
  let styles = 0
  const hook = registerHooks({
    resolve (specifier, context, next) {
      if (!specifier.startsWith('@xterm/')) return next(specifier, context)
      // Vite records the href even on failure. A second import resolves
      // without issuing another stylesheet request.
      if (specifier.endsWith('xterm.css') && ++styles === 1) throw new Error('stylesheet failed')
      return { shortCircuit: true, url: 'data:text/javascript,export class Terminal {}' }
    }
  })
  t.after(() => hook.deregister())
  const loader = await import('../../client/components/terminal/xterm-loader.js?failed-css')
  await loader.preloadDefaultTerminal({ hasNodePty: true, _config: { initDefaultTabOnStart: true } })
  await assert.rejects(loader.loadTerminalDependencies(), /stylesheet failed/)
  assert.equal(styles, 1)
  assert.equal(window.xtermAddons.Terminal, undefined)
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

test('desktop starts authorized reads once and preserves their normal failure handling', async () => {
  const { preloadDesktopProfile } = await import('../../client/entry/desktop-startup.js')
  const calls = []
  const pre = {
    async runGlobalAsync (name, names) {
      calls.push(name)
      if (name === 'init') return { profileRevision: 1 }
      if (name === 'getProfileRevision') return 1
      if (name === 'loadInitData') {
        assert.ok(names.includes('addressBookmarksLocal'))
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
  assert.deepEqual(calls, ['init', 'loadInitData', 'windowStorage'])
  await new Promise(resolve => setImmediate(resolve))
  const { init, tables, storage } = await et.desktopStartup.take()
  assert.deepEqual(await init, { profileRevision: 1 })
  assert.equal(await storage, 'windowStorage')
  await assert.rejects(tables, /read failure/)
  assert.deepEqual(calls, ['init', 'loadInitData', 'windowStorage', 'getProfileRevision'])
})

test('desktop waits for a peer restore to finish and invalidates settings and tables together', async () => {
  const { preloadDesktopProfile } = await import('../../client/entry/desktop-startup.js')
  const { createProfileData } = require('../../app/lib/profile-data')
  const settings = Promise.withResolvers()
  const bookmarks = Promise.withResolvers()
  let revision = 0
  const profile = createProfileData({
    tables: ['bookmarks'],
    dbAction: async (table, op) => op === 'find' ? [] : null,
    getConfig: () => ({ onStartSessions: ['old'] }),
    saveUserConfig: () => settings.promise,
    notify (name) {
      revision++
      if (name === 'bookmarks') bookmarks.resolve()
    }
  })
  const et = { openCommonChannel: () => {} }
  const pre = {
    runGlobalAsync (name) {
      return profile.enqueue(() => name === 'init' ? { profileRevision: revision } : revision)
    }
  }
  preloadDesktopProfile({ et, pre })
  const restore = profile.restore({}, { bookmarks: [{ id: 'new', title: 'new' }] }, { onStartSessions: ['new'] })
  await bookmarks.promise
  const startup = et.desktopStartup.take()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(revision, 1)
  settings.resolve()
  await restore
  assert.equal(revision, 2)
  assert.deepEqual(await startup, { init: et.desktopStartup.init, refreshConfig: true })
})

test('startup table names load before the shared UI dependencies', async t => {
  const { resolve } = require('node:path')
  const viteRoot = resolve(__dirname, '../../build/vite')
  t.mock.method(process, 'cwd', () => viteRoot)
  const { default: config } = await import('../../build/vite/conf.js')
  const { groups } = config.build.rollupOptions.output.codeSplitting
  const tables = groups.find(group => group.name === 'db-names')
  const shared = groups.find(group => group.name === 'shared')
  assert.ok(tables.test.test(require.resolve('../../client/common/db-names.ts')))
  assert.ok(tables.priority > (shared.priority || 0))
  assert.equal(tables.minSize, 0)
})
