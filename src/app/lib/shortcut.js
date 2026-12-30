/**
 * shortcut controll
 */

const log = require('../common/log')

let shortcut

function registerHotkey (globalShortcut, getFocusedWindow, key) {
  try {
    return globalShortcut.register(key, () => {
      if (shortcut !== key) return
      const win = getFocusedWindow()
      if (!win) return
      if (win.isFocused()) win.minimize()
      else win.show()
    })
  } catch {
    // A shortcut imported from another platform may not parse here.
    return false
  }
}

/**
 * init hotkey
 * @param {object} globalShortcut
 * @param {Function} getFocusedWindow
 * @param {object} config
 */
exports.initShortCut = (globalShortcut, getFocusedWindow, config) => {
  const newShortcut = config.hotkey || ''
  // Each new window initializes the same application-wide binding.
  if (shortcut === newShortcut && (!shortcut || globalShortcut.isRegistered(shortcut))) return
  if (shortcut) {
    globalShortcut.unregister(shortcut)
  }
  if (newShortcut && !registerHotkey(globalShortcut, getFocusedWindow, newShortcut)) {
    shortcut = ''
    log.warn('Shortcut registration failed.')
    return
  }
  shortcut = newShortcut
}

exports.withHotkeyRegistration = (globalShortcut, getFocusedWindow, save) => {
  const active = key => key === shortcut && (!key || globalShortcut.isRegistered(key))
  const register = key => registerHotkey(globalShortcut, getFocusedWindow, key)

  // Settings checks availability before submitting an edit. A different
  // window may win the merge, so leave the saved shortcut in place.
  function checkHotkey (key) {
    if (!key || active(key)) return true
    if (!register(key)) return false
    globalShortcut.unregister(key)
    return true
  }

  // The profile queue only passes us accepted edits. Reserve the new key
  // through the save so another application cannot claim either binding.
  async function saveUserConfig (patch) {
    const key = patch.hotkey
    if (!Object.hasOwn(patch, 'hotkey') || active(key)) return save(patch)
    if (key && !register(key)) {
      // An unavailable accelerator must not discard the rest of an import.
      const { hotkey, ...rest } = patch
      if (Object.keys(rest).length) await save(rest)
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
