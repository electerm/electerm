const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

test('resize stores CSS dimensions, saves native dimensions and collapses mobile panes', async () => {
  const delays = []
  let saved
  let zoom
  const window = {
    innerWidth: 500,
    outerWidth: 750,
    innerHeight: 600,
    outerHeight: 900,
    store: { layout: 'c2', setLayout: layout => { window.store.layout = layout } }
  }
  const stubs = {
    'lodash-es': {
      debounce (fn, delay, opts) {
        delays.push([delay, opts?.leading])
        return fn
      }
    },
    '../common/constants/layout.ts': { mobileBreakpoint: 600, splitMap: { c1: 'c1' } },
    '../components/common/ref': { getTerminalRef: () => ({ zoom: n => { zoom = n } }) },
    '../services/window.ts': {
      getScreenSize: () => ({ width: 1440, height: 960 }),
      isMaximized: () => false,
      setWindowSize: size => { saved = size }
    }
  }
  Object.assign(window.store, await load('common', window, stubs), await load('session', window, stubs))
  assert.deepEqual(delays, [[100, true], [500, undefined]])
  await window.store.onResize()
  assert.equal(window.store.layout, 'c1')
  assert.equal(window.store.innerWidth, 500)
  assert.equal(window.store.height, 600)
  assert.equal(saved.innerWidth, 750)
  assert.equal(saved.height, 900)
  assert.equal(saved.screenWidth, 1440)
  window.store.zoomTerminal(-4)
  assert.equal(zoom, -1)
})

test('focus recovers every pane and a modal receives selection exclusively', async () => {
  const calls = []
  const window = { store: { activeTabId: 'b', activeTabId0: 'a', activeTabId4: 'b', activeTabIdOld: 'c' } }
  const document = { activeElement: { select: () => calls.push('input') }, querySelector: () => true }
  const actions = await load('event', window, {
    '../components/common/ref': {
      getTerminalRef: () => ({ term: { selectAll: () => calls.push('terminal') } })
    },
    '../components/terminal/terminal-render-recovery.mts': {
      recoverVisibleTerminals: (ids, getRef, active) => calls.push([...ids, active])
    }
  }, { document })
  actions.focus()
  actions.selectall()
  document.activeElement = {}
  document.querySelector = () => false
  actions.selectall()
  assert.deepEqual(calls, [['a', 'b', 'b', 'b'], 'input', 'terminal'])
})

test('language lists tolerate startup and exit prompts dispatch the requested action', async () => {
  const calls = []
  let modal
  const window = {
    et: {},
    translate: key => key,
    store: { config: { confirmBeforeExit: true }, doRestart: () => calls.push('restart') }
  }
  const actions = await load('common', window, {
    'lodash-es': { debounce: fn => fn },
    '../components/tabs/confirm-quit': options => { modal = options },
    '../services/window.ts': {
      cancelExit: () => calls.push('cancel'),
      confirmExit: name => calls.push(name)
    }
  })
  assert.equal(actions.getLangNames().length, 0)
  window.et.langs = [{ id: 'en_us', name: 'English' }]
  assert.equal(actions.getLangName(), 'English')
  const evt = {}
  actions.beforeExit(evt)
  assert.equal(evt.returnValue, false)
  modal.onCancel()
  assert.equal(window.confirmExit, false)
  window.exitFunction = 'doRestart'
  actions.beforeExit(evt)
  modal.onOk()
  actions.beforeExitApp({}, 'quit')
  modal.onCancel()
  actions.beforeExitApp({}, 'quit')
  modal.onOk()
  assert.deepEqual(calls, ['restart', 'cancel', 'quit'])
})

test('sidebar selection accepts tab keys and ignores unrelated strings', async () => {
  const window = { store: { sidebarPanelTab: 'bookmarks' } }
  const { handleSidebarPanelTab } = await load('sidebar', window)
  handleSidebarPanelTab('history')
  assert.equal(window.store.sidebarPanelTab, 'history')
  handleSidebarPanelTab('')
  assert.equal(window.store.sidebarPanelTab, 'history')
})
