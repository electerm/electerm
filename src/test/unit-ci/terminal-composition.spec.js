const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { shortcutPlatform } = require('../../client/components/shortcuts/shortcut-utils.ts')

// Compile the actual component, method groups and shortcut dispatcher. Leave
// renderer-only dependencies (styles, antd, xterm and transport) outside.
async function compile (name) {
  const input = require.resolve(`../../client/components/${name}`)
  const terminal = /mixins[/\\]|[/\\]term-|right-click-(behavior|report)|typed-line|interactive-prompt-state/
  const shortcuts = /shortcut-handler|shortcut-utils|shortcuts-defaults|terminal-key-combo|native-hotkey|get-key-char|platform\.[jt]s/
  const { output } = await build({
    input,
    external: id => id !== input && !terminal.test(id) && !shortcuts.test(id),
    write: false,
    output: { format: 'cjs' }
  })
  return output[0].code
}

let terminal, control, tab, menu
before(async () => {
  [terminal, control, tab, menu] = await Promise.all([
    'terminal/terminal.tsx', 'shortcuts/shortcut-control.tsx', 'tabs/tab.tsx', 'sys-menu/menu-btn.tsx'
  ].map(compile))
})

function load (code, store = {}, et = {}) {
  const module = {}
  const refs = new Map()
  const stubs = {
    react: require('react'),
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@electerm/manate/react/class-components': require('react'),
    'lodash-es': require('lodash-es'),
    classnames: require('classnames'),
    './tab-switcher.ts': require('../../client/components/shortcuts/tab-switcher.ts'),
    './startup-queue.ts': { StartupQueue: class { dispose () {} } },
    '../common/ref.ts': { refs: { add: refs.set.bind(refs), remove: refs.delete.bind(refs) }, refsStatic: new Map(), pendingTabMoves: new WeakMap() },
    '../common/ref': { refsTabs: { add () {} } },
    '../../common/constants.ts': { paneMap: { terminal: 'terminal' }, connectionMap: { serial: 'serial' } },
    '../../common/ai-feature.ts': { isAIDisabled: () => true }
  }
  runInNewContext(code, {
    module,
    window: { translate: key => key, store, et, cancelAnimationFrame () {}, removeEventListener () {} },
    document: {},
    navigator,
    clearTimeout,
    clearInterval,
    require: name => stubs[name] || {}
  })
  return { Component: module.exports, refs }
}

function props (id, shortcuts = {}) {
  return { tab: { id }, config: { sessionLogPath: '/logs', shortcuts } }
}

test('panes share ordinary methods but keep their callbacks, state and subscriptions isolated', t => {
  const { Component: Term } = load(terminal)
  const a = new Term(props('a'))
  const b = new Term(props('b'))
  assert.equal(a.getVisibleTerminal, b.getVisibleTerminal)
  assert.notEqual(a.timers, b.timers)
  assert.notEqual(a.domRef, b.domRef)
  assert.notEqual(a.terminalColorQueryDisposables, b.terminalColorQueryDisposables)
  const { onBufferChange, onData, oncloseSocket, subscribeViewPaused, isViewPaused } = a
  onData('x')
  onBufferChange({ type: 'alternate' })
  assert.equal(a.typedLine.text, 'x')
  assert.equal(a.bufferMode, 'alternate')
  assert.equal(b.typedLine, undefined)
  assert.equal(b.bufferMode, undefined)
  a.resumingMove = true
  a.onClose = true
  oncloseSocket.call(b)
  assert.equal(a.resumingMove, false)
  assert.equal(b.resumingMove, undefined)

  const notify = t.mock.fn()
  const unsubscribe = subscribeViewPaused(notify)
  a.state.viewPaused = true
  assert.equal(isViewPaused(), true)
  assert.equal(b.isViewPaused(), false)
  assert.equal(a.onViewPausedChange, notify)
  assert.equal(b.onViewPausedChange, undefined)
  unsubscribe()
  assert.equal(a.onViewPausedChange, undefined)
})

test('rendered handlers and capture listeners keep the original pane through unmount', t => {
  const { Component: Term, refs } = load(terminal)
  const pane = new Term(props('a'))
  const dom = { addEventListener: t.mock.fn(), removeEventListener: t.mock.fn() }
  pane.domRef.current = dom
  pane.term = { modes: { mouseTrackingMode: 'vt200' }, focus: t.mock.fn(), clear: t.mock.fn(), dispose: t.mock.fn() }
  pane.attachRightClickGuard()
  const { menu, children } = pane.render().props
  assert.equal(children.props.onTouchCancel, pane.render().props.children.props.onTouchCancel)
  pane.dragSelect = {}
  children.props.onTouchCancel()
  assert.equal(pane.dragSelect, null)
  menu.onClick({ key: 'onClear' })
  assert.equal(pane.term.clear.mock.callCount(), 1)
  const listener = dom.addEventListener.mock.calls[0].arguments
  const capture = listener[1]
  const stopPropagation = t.mock.fn()
  capture({ button: 2, stopPropagation })
  assert.equal(stopPropagation.mock.callCount(), 1)
  assert.equal(refs.get('term-a'), pane)
  pane.componentWillUnmount()
  assert.equal(refs.has('term-a'), false)
  assert.deepEqual(dom.removeEventListener.mock.calls[0].arguments, listener)
})

test('terminal, global shortcuts and shortcut labels follow the current props', t => {
  const store = { activeTabId: 'a', currentQuickCommands: [], closeTab: t.mock.fn() }
  const { Component: Term } = load(terminal, store)
  const { Component: Control } = load(control, store)
  const shortcuts = {
    ['app_closeCurrentTab_' + shortcutPlatform]: 'alt+j',
    ['terminal_clear_' + shortcutPlatform]: 'alt+k'
  }
  const updated = props('a', shortcuts)
  const pane = new Term(props('a'))
  const { handleKeyboardEvent } = pane
  pane.props = updated
  pane.term = { buffer: { active: { type: 'normal' } }, focus () {}, clear: t.mock.fn() }
  const event = { type: 'keydown', altKey: true, code: 'KeyK', preventDefault: t.mock.fn(), stopPropagation: t.mock.fn() }
  assert.equal(handleKeyboardEvent(event), false)
  assert.equal(pane.term.clear.mock.callCount(), 1)
  assert.equal(event.preventDefault.mock.callCount(), 1)
  const app = new Control(updated)
  assert.equal(app.handleKeyboardEvent({ ...event, code: 'KeyJ' }), false)
  app.closeCurrentTabShortcut.cancel()
  assert.equal(store.closeTab.mock.calls[0].arguments[0], 'a')
  for (const source of [tab, menu]) {
    const { Component } = load(source)
    const viewer = new Component(props('a'))
    assert.equal(viewer.getShortcut('app_closeCurrentTab'), 'alt+w')
    viewer.props = updated
    assert.equal(viewer.getShortcut('app_closeCurrentTab'), 'alt+j')
  }
})

test('the system menu respects platform, local terminal availability and host overrides', () => {
  const keys = (et, hasNodePty) => {
    const { Component } = load(menu, { hasNodePty }, et)
    const entries = new Component(props('a')).renderContext()
    return Array.from(entries, entry => entry.key)
  }
  const sysMenus = ['newWindow', 'remoteHost', 'addTab', 'layout', 'zoom', 'other']
  assert.deepEqual(keys({ sysMenus }, true), ['remoteHost', 'addTab', 'newWindow', 'layout', 'zoom'])
  assert.deepEqual(keys({ sysMenus, isWebApp: true }, false), ['layout', 'zoom'])
  assert.deepEqual(keys({ sysMenus: [] }, true), [])
  assert.ok(keys({}, false).includes('openSetting'))
})
