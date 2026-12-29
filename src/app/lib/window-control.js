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
const { getFocusedWindow, getWindowState } = require('./window-manager')
const { restoreWindowBounds, getWindowsWindowState } = require('./window-restore')
const log = require('../common/log')

let lastPlacementWrite

exports.waitForWindowPlacement = async (event) => {
  if (!lastPlacementWrite) return
  event.preventDefault()
  // Legacy Windows builds use NeDB, which queues writes to the same datastore.
  await lastPlacementWrite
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

exports.getWindowSize = async () => {
  return exports.getWindowSizeDep()
}

exports.getWindowSizeDep = async () => {
  const windowSizeLastState = await lastStateManager.get('windowSize')
  const windowPosLastState = windowSizeLastState?.normalBounds || await lastStateManager.get('windowPos')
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

exports.trackWindowsWindowState = (win, screen) => {
  let pending
  let timer
  const flush = () => {
    clearTimeout(timer)
    if (pending) {
      const write = lastStateManager.set('windowSize', pending).catch(log.error)
      lastPlacementWrite = write
      write.then(() => {
        if (lastPlacementWrite === write) lastPlacementWrite = null
      })
      pending = null
    }
  }
  const remember = () => {
    const state = getWindowsWindowState(win, screen)
    if (!state) return
    // Capture before a minimize/fullscreen transition, but coalesce writes during a drag.
    pending = state
    clearTimeout(timer)
    timer = setTimeout(flush, 100)
  }
  for (const event of ['maximize', 'unmaximize', 'move', 'resize']) {
    win.on(event, remember)
  }
  win.on('close', () => {
    remember()
    flush()
  })
}

exports.setWindowPos = (pos) => {
  lastStateManager.set('windowPos', pos)
}
