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

exports.withHotkeyRegistration = (globalShortcut, getFocusedWindow, save) => {
  const active = key => key === shortcut && (!key || globalShortcut.isRegistered(key))

  // Settings checks availability before submitting an edit. A different
  // window may win the merge, so leave the saved shortcut in place.
  function checkHotkey (key) {
    if (!key || active(key)) return true
    if (!globalShortcut.register(key, () => {})) return false
    globalShortcut.unregister(key)
    return true
  }

  // The profile queue only passes us accepted edits. Reserve the new key
  // through the save so another application cannot claim either binding.
  async function saveUserConfig (patch) {
    const key = patch.hotkey
    if (!Object.hasOwn(patch, 'hotkey') || active(key)) return save(patch)
    if (key && !globalShortcut.register(key, () => {
      if (shortcut === key) getFocusedWindow()?.show()
    })) {
      throw new Error('Hotkey registration failed')
    }
    let result
    try {
      result = await save(patch)
    } catch (err) {
      if (key) globalShortcut.unregister(key)
      throw err
    }
    if (shortcut && shortcut !== key) globalShortcut.unregister(shortcut)
    shortcut = key
    return result
  }

  return { checkHotkey, saveUserConfig }
}
