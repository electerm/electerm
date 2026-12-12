/**
 * shortcut controll
 */

const log = require('../common/log')

let shortcut

/**
 * init hotkey
 * @param {object} globalShortcut
 * @param {object} win
 * @param {object} config
 */
exports.initShortCut = (globalShortcut, win, config) => {
  shortcut = config.hotkey || ''
  if (shortcut) {
    globalShortcut.register(shortcut, () => {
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

exports.changeHotkeyReg = (globalShortcut, win) => {
  return newHotkey => {
    if (newHotkey === shortcut && (!shortcut || globalShortcut.isRegistered(shortcut))) {
      return true
    }
    // Keep the working accelerator if Electron rejects the requested one.
    if (newHotkey && !globalShortcut.register(newHotkey, () => win.show())) {
      return false
    }
    if (shortcut && shortcut !== newHotkey) globalShortcut.unregister(shortcut)
    shortcut = newHotkey
    return true
  }
}
