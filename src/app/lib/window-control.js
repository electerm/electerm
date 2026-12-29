/**
 * manage window size save read and set
 */

const lastStateManager = require('./last-state')
const {
  isDev,
  isWin,
  minWindowWidth,
  minWindowHeight
} = require('../common/runtime-constants')
const { getFocusedWindow, getWindowState, getWindows, windowKey } = require('./window-manager')
const { restoreWindowBounds, getWindowsWindowState } = require('./window-restore')
const log = require('../common/log')

let lastPlacementWrite

// Store only the active slots. A window closed independently is absent
// from the next launch, even if the slot has a saved workspace.
exports.rememberOpenWindows = () => {
  const windows = getWindows()
  // A newly allocated slot can still contain a previously closed window's
  // session until its new owner has logged in and installed the watcher.
  const slots = windows.map(getWindowState).filter(state => state.restore).map(state => state.slot)
  if (windows.length) rememberPlacement('openWindowSlots', slots)
}

function rememberPlacement (key, value) {
  const write = lastStateManager.set(key, value).catch(log.error)
  lastPlacementWrite = write
  write.then(() => {
    if (lastPlacementWrite === write) lastPlacementWrite = null
  })
}

exports.waitForWindowWrites = async (event, pending) => {
  if (!lastPlacementWrite && !pending) return
  event.preventDefault()
  // Legacy Windows builds use NeDB, which queues writes to the same datastore.
  await Promise.all([lastPlacementWrite, pending])
  require('electron').app.quit()
}

exports.getScreenCurrent = (win = getFocusedWindow()) => {
  const rect = win
    ? win.getBounds()
    : {
        x: 0,
        y: 0,
        height: minWindowHeight,
        width: minWindowWidth
      }
  const { screen } = require('electron')
  return screen.getDisplayMatching(rect)
}

exports.getScreenSize = (win) => {
  const screen = exports.getScreenCurrent(win)
  return {
    ...screen.workAreaSize,
    x: screen.workArea.x,
    y: screen.workArea.y
  }
}

exports.maximize = (win = getFocusedWindow()) => {
  if (!win) {
    return
  }
  if (!isWin) getWindowState(win).oldRectangle = win.getBounds()
  win.maximize()
}

exports.unmaximize = (win = getFocusedWindow()) => {
  if (!win) {
    return
  }
  if (isWin) return win.unmaximize()
  const oldRectangle = getWindowState(win).oldRectangle || {
    width: minWindowWidth,
    height: minWindowHeight,
    x: 200,
    y: 200
  }
  win.unmaximize()
  win.setBounds(oldRectangle)
}

// macOS only. After switching between apps in native fullscreen, the Spaces
// transition can leave the window frame itself stuck at an intermediate
// (about half height) size — no resize event follows, and the terminal keeps
// rendering in the top half. When fullscreen content bounds do not cover the
// screen, snap the window back to the full screen bounds; the resulting
// resize event lets the renderer recover with its normal logic.
exports.repairFullScreenGeometry = (win = getFocusedWindow()) => {
  if (!win || win.isDestroyed() || !win.isFullScreen()) {
    return false
  }
  const { screen } = require('electron')
  const display = screen.getDisplayMatching(win.getBounds())
  const { width, height } = win.getContentBounds()
  const { width: screenWidth, height: screenHeight } = display.bounds
  // Small tolerance for the menu bar / rounding on some displays.
  if (width >= screenWidth - 2 && height >= screenHeight - 2) {
    return false
  }
  win.setBounds(display.bounds)
  return true
}

exports.getWindowSize = async slot => {
  return exports.getWindowSizeDep(slot)
}

exports.getWindowSizeDep = async slot => {
  const windowSizeLastState = await lastStateManager.get(windowKey('windowSize', slot))
  const windowPosLastState = windowSizeLastState?.normalBounds || await lastStateManager.get(windowKey('windowPos', slot))
  const { screen } = require('electron')
  const bounds = restoreWindowBounds({
    screen,
    windowSizeLastState,
    windowPosLastState,
    isDev,
    minWindowWidth,
    minWindowHeight
  })
  // Older records inferred isMaximized from the work area and have no normal bounds.
  const maximized = isWin && !isDev && !!windowSizeLastState?.normalBounds &&
    windowSizeLastState.isMaximized === true
  return { ...bounds, maximized }
}

function getWindowPos (win) {
  if (win.isMinimized() || win.isFullScreen()) return null
  const { x, y } = win.getNormalBounds()
  return { x, y }
}

exports.trackWindowPlacement = (win, screen) => {
  const key = windowKey(isWin ? 'windowSize' : 'windowPos', getWindowState(win).slot)
  let pending
  let timer
  const flush = () => {
    clearTimeout(timer)
    if (pending) {
      rememberPlacement(key, pending)
      pending = null
    }
  }
  const remember = () => {
    const state = isWin ? getWindowsWindowState(win, screen) : getWindowPos(win)
    if (!state) return
    // Capture before a minimize/fullscreen transition, but coalesce writes during a drag.
    pending = state
    clearTimeout(timer)
    timer = setTimeout(flush, 100)
  }
  const capture = () => {
    remember()
    flush()
  }
  const events = isWin ? ['maximize', 'unmaximize', 'move', 'resize'] : ['move']
  for (const event of events) win.on(event, remember)
  win.on('close', capture)
  win.on('closed', flush)
  // macOS and Linux get sizes from the renderer. A drop or cascade can
  // set the final position before any move listener has been attached.
  if (!isWin) capture()
}
