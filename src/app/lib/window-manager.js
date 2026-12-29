const globalState = require('./glob-state')

const windows = new Map()
const windowStates = new Map()
const startupLaunches = []

function takeStartupLaunches () {
  return startupLaunches.splice(0)
}

function isAlive (win) {
  return !!win && (typeof win.isDestroyed !== 'function' || !win.isDestroyed())
}

function getWindows () {
  return Array.from(windows.values()).filter(isAlive)
}

function getFocusedWindow () {
  const focused = getWindows().find(win => {
    return typeof win.isFocused === 'function' && win.isFocused()
  })
  if (focused) {
    return focused
  }
  const current = globalState.get('win')
  if (isAlive(current) && windows.has(current.id)) {
    return current
  }
  const all = getWindows()
  return all[all.length - 1] || null
}

function windowKey (name, slot) {
  return slot ? name + ':' + slot : name
}

// macOS may hand us a link or file before the first window exists. Once
// assigned, only the target window may drain it after installing listeners
// and signing in, even if another window becomes ready first.
function sendLaunch (channel, data) {
  const win = globalState.get('win')
  if (!isAlive(win)) {
    if (data) startupLaunches.push({ channel, data })
    return
  }
  if (win.isMinimized()) win.restore()
  win.focus()
  if (!data) return
  const state = getWindowState(win)
  if (state && !globalState.get('desktopDocuments')?.isAuthorized(state.readyDocument)) {
    state.pendingLaunches.push({ channel, data })
    return
  }
  win.webContents.send(channel, data)
}

function registerWindow (win, { initialTab = null, secondary = false, slot, launch, restore = slot !== undefined || !secondary } = {}) {
  const used = new Set(Array.from(windowStates.values(), state => state.slot))
  if (slot === undefined || used.has(slot)) {
    slot = 0
    while (used.has(slot)) slot++
  }
  // Do not remove a source tab while the destination is still loading or
  // waiting for login. Closing the destination cancels the handoff.
  let finishTransfer
  const transfer = initialTab && new Promise(resolve => { finishTransfer = resolve })
  windows.set(win.id, win)
  windowStates.set(win.id, {
    initialTab,
    transfer,
    finishTransfer,
    secondary,
    slot,
    restore,
    launch,
    pendingLaunches: takeStartupLaunches(),
    closeAction: 'closeApp',
    oldRectangle: null
  })
  globalState.set('win', win)
  return win
}

function removeWindow (win) {
  getWindowState(win)?.finishTransfer?.(false)
  windows.delete(win.id)
  windowStates.delete(win.id)
  if (globalState.get('win') === win) {
    globalState.set('win', null)
    globalState.set('win', getFocusedWindow())
  }
}

function setFocusedWindow (win) {
  if (isAlive(win) && windows.has(win.id)) {
    globalState.set('win', win)
  }
}

function getWindowByWebContents (webContents) {
  return getWindows().find(win => win.webContents === webContents) || null
}

function getWindowState (win) {
  return win ? windowStates.get(win.id) : undefined
}

function consumeInitialTab (win) {
  const state = getWindowState(win)
  if (!state) {
    return null
  }
  const tab = state.initialTab
  state.initialTab = null
  return tab
}

function setCloseAction (win, closeAction) {
  const state = getWindowState(win)
  if (state) {
    state.closeAction = closeAction
  }
}

module.exports = {
  sendLaunch,
  takeStartupLaunches,
  windowKey,
  consumeInitialTab,
  getFocusedWindow,
  getWindowByWebContents,
  getWindowState,
  getWindows,
  registerWindow,
  removeWindow,
  setCloseAction,
  setFocusedWindow
}
