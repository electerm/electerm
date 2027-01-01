const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

// Keep the real state, getters, registry and layout actions. Replace the
// renderer-only imports and count invocations of the method factories.
async function loadStore () {
  const input = require.resolve('../../client/store/store.ts')
  const core = /\/(?:init-state|methods|layout|layout-splits|build-map)(?:\.ts)?$/
  const { output } = await build({
    input,
    external: id => id !== input && !core.test(id),
    write: false,
    output: { format: 'cjs' }
  })
  let reads = 0
  let factories = 0
  const window = { translate: key => key, innerWidth: 1000, et: {}, pre: { runSync: () => true } }
  const constants = {
    settingMap: { bookmarks: 'bookmarks' },
    splitMap: { c1: 'c1', c2: 'c2' },
    terminalSshConfigType: 'ssh-config',
    infoTabs: {},
    syncTypes: {},
    fileOperationsMap: {},
    sidebarWidth: 43,
    mobileBreakpoint: 600
  }
  const storage = { getItem: () => '', getItemJSON: (_, fallback) => fallback }
  const module = { exports: {} }
  runInNewContext(output[0].code, {
    module,
    exports: module.exports,
    window,
    require: name => {
      if (name === '@electerm/manate') return require(name)
      if (/\/common\/constants(\.ts)?$/.test(name)) return constants
      if (name.includes('safe-local-storage')) return storage
      if (name.includes('services/window')) return { isMaximized: () => false }
      if (name.includes('init-setting-item')) return () => ({})
      if (name.includes('/common/ref')) return { getTabRef () { reads++ } }
      if (name === 'json-deep-copy') return require(name)
      if (/^\.\/(sync|setting|terminal-theme)\.[jt]s$/.test(name)) {
        return () => { factories++; return {} }
      }
      return {}
    }
  })
  return { window, Store: module.exports.StateStore, reads: () => reads, factories: () => factories }
}

test('store instances keep separate state and share one lazy method registry', async () => {
  const { window, Store, reads, factories } = await loadStore()
  const first = new Store()
  const second = new Store()
  window.store = first
  assert.equal(factories(), 3)
  assert.notEqual(first.tabs, second.tabs)
  assert.notEqual(first.tabActivity, second.tabActivity)
  assert.notEqual(first.layoutSplits, second.layoutSplits)
  assert.equal(Object.hasOwn(first, 'setLayoutSplit'), false)
  assert.equal(typeof first.setLayoutSplit, 'function')
  assert.equal(first.setLayoutSplit, second.setLayoutSplit)
  assert.equal(reads(), 0)
  assert.equal(first.currentTab, null)
  assert.equal(reads(), 1)
  assert.equal(first.bookmarkGroupTree.get(undefined), first.bookmarkGroups[0])
  assert.equal(first.hasSshConfig(), false)
  first.bookmarkGroups = [{ id: 'ssh-config' }]
  assert.equal(first.hasSshConfig(), true)
  assert.equal(first.bookmarkGroupTree.get('ssh-config'), first.bookmarkGroups[0])
  const previous = first.layoutSplits
  first.layout = 'c2'
  first.setLayoutSplit(0, 0.45, 1200)
  assert.notEqual(first.layoutSplits, previous)
  assert.equal(first.layoutSplits.c2[0], 0.45)
  assert.equal(second.layoutSplits.c2[0], 0.5)
  first.isMobile = true
  assert.equal(first.leftSidePanelWidth, first.innerWidth)
  first.isMobile = false
  assert.equal(first.leftSidePanelWidth, 300)
})
