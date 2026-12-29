/**
 * shortcut controll
 */

const log = require('../common/log')

let shortcut

/**
 * init hotkey
 * @param {object} globalShortcut
 * @param {Function} getFocusedWindow
 * @param {object} config
 */
exports.initShortCut = (globalShortcut, getFocusedWindow, config) => {
  const newShortcut = config.hotkey || ''
  if (shortcut) {
    globalShortcut.unregister(shortcut)
  }
  shortcut = newShortcut
  if (shortcut) {
    globalShortcut.register(shortcut, () => {
      const win = getFocusedWindow()
      if (!win) {
        return
      }
      if (win.isFocused()) {
        win.minimize()
      } else {
        win.restore()
      }
    })
    const ok = globalShortcut.isRegistered(shortcut)
    if (!ok) {
      log.warn('shortcut Registration failed.')
    }
  }
}

exports.changeHotkeyReg = (globalShortcut, getFocusedWindow) => {
  return newHotkey => {
    if (newHotkey === shortcut && (!shortcut || globalShortcut.isRegistered(shortcut))) {
      return true
    }
    // Keep the working accelerator if Electron rejects the requested one.
    if (newHotkey && !globalShortcut.register(newHotkey, () => getFocusedWindow()?.show())) {
      return false
    }
    if (shortcut && shortcut !== newHotkey) globalShortcut.unregister(shortcut)
    shortcut = newHotkey
    return true
  }
}
