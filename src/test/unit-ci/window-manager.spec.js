const { afterEach, describe, it } = require('node:test')
const assert = require('node:assert/strict')
const globalState = require('../../app/lib/glob-state')
const {
  consumeInitialTab,
  getFocusedWindow,
  getWindowByWebContents,
  getWindowState,
  getWindows,
  registerWindow,
  removeWindow,
  setCloseAction,
  setFocusedWindow
} = require('../../app/lib/window-manager')

const registered = []
let nextId = 1

function createWindow (options) {
  const win = {
    id: nextId++,
    webContents: {},
    destroyed: false,
    focused: false,
    isDestroyed () {
      return this.destroyed
    },
    isFocused () {
      return this.focused
    }
  }
  registered.push(registerWindow(win, options))
  return win
}

afterEach(() => {
  for (const win of registered.splice(0)) {
    win.destroyed = true
    removeWindow(win)
  }
  globalState.set('win', null)
})

describe('application window registry', () => {
  it('routes webContents to their own application window only', () => {
    const first = createWindow()
    const second = createWindow()

    assert.deepEqual(getWindows(), [first, second])
    assert.equal(getWindowByWebContents(first.webContents), first)
    assert.equal(getWindowByWebContents(second.webContents), second)
    assert.equal(getWindowByWebContents({}), null)
  })

  it('cancels an unaccepted transfer and reuses slots only after close', async () => {
    const first = createWindow()
    const target = createWindow({ initialTab: { id: 'detached' }, secondary: true })
    const state = getWindowState(target)
    assert.equal(getWindowState(first).slot, 0)
    assert.equal(state.slot, 1)
    assert.equal(state.restore, false)
    target.destroyed = true
    Object.defineProperty(target, 'id', {
      get () { throw new TypeError('Object has been destroyed') }
    })
    removeWindow(target)
    assert.equal(await state.transfer, false)
    assert.equal(getWindowState(target), undefined)
    assert.equal(getFocusedWindow(), first)
    const replacement = createWindow({ secondary: true })
    assert.equal(getWindowState(replacement).slot, 1)
  })

  it('tracks focus and falls back to a remaining window on close', () => {
    const first = createWindow()
    const second = createWindow()
    first.focused = true
    setFocusedWindow(first)
    assert.equal(getFocusedWindow(), first)

    first.focused = false
    second.focused = true
    setFocusedWindow(second)
    assert.equal(getFocusedWindow(), second)

    second.destroyed = true
    removeWindow(second)
    assert.equal(getFocusedWindow(), first)
    assert.equal(globalState.get('win'), first)
  })

  it('consumes initial tab data once for the intended window', () => {
    const tab = { id: 'detached-tab', title: 'remote' }
    const first = createWindow({ initialTab: tab })
    const second = createWindow()

    assert.equal(consumeInitialTab(second), null)
    assert.equal(consumeInitialTab(first), tab)
    assert.equal(consumeInitialTab(first), null)
  })

  it('keeps close and restore state independent between windows', () => {
    const first = createWindow()
    const second = createWindow()
    const bounds = { x: 20, y: 30, width: 900, height: 700 }

    getWindowState(first).oldRectangle = bounds
    setCloseAction(first, 'exit')

    assert.equal(getWindowState(first).oldRectangle, bounds)
    assert.equal(getWindowState(first).closeAction, 'exit')
    assert.equal(getWindowState(second).oldRectangle, null)
    assert.equal(getWindowState(second).closeAction, 'closeApp')
  })
})

it('confirms application quit once on the focused window before closing any window', async t => {
  const Module = require('node:module')
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'electron' || name === './db' || name === '../common/log') return {}
    return load.call(this, name, ...args)
  })
  const { beforeQuit, onClose } = require('../../app/lib/on-close')
  const first = createWindow()
  const second = createWindow()
  first.focused = true
  const messages = []
  first.webContents.send = (...args) => messages.push(args)
  globalState.set('config', { confirmBeforeExit: true })
  t.after(() => {
    globalState.set('config', {})
    globalState.set('quitting', false)
  })
  const event = { preventDefault: t.mock.fn() }
  beforeQuit(event)
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.deepEqual(messages, [['confirm-exit', 'quit']])
  assert.equal(globalState.get('quitting'), false)
  globalState.set('quitting', true)
  beforeQuit(event)
  await onClose(event, first)
  await onClose(event, second)
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.equal(messages.length, 1)
})
