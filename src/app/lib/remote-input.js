// Translate only known KeyboardEvent.code values to RobotJS names. Never
// forward a peer-supplied key name or a native method name to the addon.
const keys = new Map([
  ['Escape', 'escape'], ['Backspace', 'backspace'], ['Tab', 'tab'], ['Space', 'space'],
  ['Enter', 'enter'], ['NumpadEnter', 'enter'], ['CapsLock', 'capslock'], ['NumLock', 'numpad_lock'],
  ['Delete', 'delete'], ['Insert', 'insert'], ['Home', 'home'], ['End', 'end'],
  ['PageUp', 'pageup'], ['PageDown', 'pagedown'], ['PrintScreen', 'printscreen'], ['ContextMenu', 'menu'],
  ['ArrowUp', 'up'], ['ArrowDown', 'down'], ['ArrowLeft', 'left'], ['ArrowRight', 'right'],
  ['ShiftLeft', 'shift'], ['ShiftRight', 'right_shift'], ['MetaLeft', 'command'], ['MetaRight', 'command'],
  ['ControlLeft', 'control'], ['ControlRight', 'right_control'], ['AltLeft', 'alt'], ['AltRight', 'right_alt'],
  ['Minus', '-'], ['Equal', '='], ['Backquote', '`'], ['BracketLeft', '['], ['BracketRight', ']'],
  ['Semicolon', ';'], ['Quote', "'"], ['Backslash', '\\'], ['IntlBackslash', '\\'],
  ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['NumpadEqual', '='], ['NumpadComma', ','],
  ['NumpadAdd', 'numpad_+'], ['NumpadSubtract', 'numpad_-'], ['NumpadMultiply', 'numpad_*'],
  ['NumpadDivide', 'numpad_/'], ['NumpadDecimal', 'numpad_.']
])
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') keys.set('Key' + letter, letter.toLowerCase())
for (const digit of '0123456789') {
  keys.set('Digit' + digit, digit)
  keys.set('Numpad' + digit, 'numpad_' + digit)
}
for (let i = 1; i <= 24; i++) keys.set('F' + i, 'f' + i)

// RobotJS maps CapsLock to Shift_Lock on X11. The remaining entries
// resolve to K_NOT_A_KEY on the indicated platform.
const unsupportedKeys = {
  linux: new Set(['CapsLock', 'NumLock', 'ContextMenu']),
  darwin: new Set(['NumLock', 'ContextMenu', 'PrintScreen', 'Insert', 'F21', 'F22', 'F23', 'F24'])
}
const modifiers = new Set(['shift', 'right_shift', 'alt', 'right_alt', 'control', 'right_control', 'command'])
const buttons = ['left', 'middle', 'right']
const normalized = n => Number.isFinite(n) && n >= 0 && n <= 1
// On macOS RobotJS builds its character table lazily and keeps it for
// the lifetime of the addon, including reconnects and renderer reloads.
const macLayouts = new WeakMap()

// Only emulate a keypad key with an unshifted main key. Otherwise RobotJS
// can type a different character, e.g. an unmodified 7 for German '/'.
function hasUnshiftedKey (layout, name) {
  for (const [code, label] of layout ? Object.entries(layout) : keys) {
    if (!code.startsWith('Numpad') && label === name) return true
  }
  return false
}

function createRemoteInput (robot, bounds, platform = process.platform) {
  // CoreGraphics takes points. Windows and X11 take physical coordinates.
  const scale = platform === 'darwin' ? 1 : bounds.scaleFactor || 1
  const left = Math.round(bounds.x * scale)
  const top = Math.round(bounds.y * scale)
  const width = Math.round(bounds.width * scale)
  const height = Math.round(bounds.height * scale)
  const heldKeys = new Map()
  const heldButtons = new Set()
  let lastX, lastY
  const wheel = [0, 0]
  // RobotJS otherwise sleeps for 10 ms on every move and key transition.
  robot.setMouseDelay(0)
  robot.setKeyboardDelay(0)
  robot.updateScreenMetrics()

  function key (code, down, layout) {
    let name = keys.get(code)
    if (!name || typeof down !== 'boolean' || unsupportedKeys[platform]?.has(code)) return false
    // RobotJS does not implement native keypad codes on X11.
    if (platform === 'linux' && name.startsWith('numpad_')) {
      name = name.slice(-1)
    }
    // RobotJS omits the extended scan-code flag for Windows keypad
    // divide, so use the same layout-checked fallback as on X11.
    if (platform === 'win32' && code === 'NumpadDivide') name = '/'
    // RobotJS accepts single ASCII characters, including punctuation that
    // is unshifted on the host but shifted on a US keyboard. Keep the
    // selected native key stable across repeats and keyup.
    if (heldKeys.has(code)) {
      name = heldKeys.get(code)
    } else if (down && name.length === 1) {
      const mac = platform === 'darwin'
      if (mac && macLayouts.has(robot)) layout = macLayouts.get(robot)
      const label = layout?.[code]
      if (label !== undefined) {
        // RobotJS only accepts one-byte printable names. A US fallback
        // could hit a different key (German Minus is ß, Slash is -).
        if (typeof label !== 'string' || !/^[!-~]$/.test(label)) return false
        name = label.toLowerCase()
      }
      if (code.startsWith('Numpad') && !hasUnshiftedKey(layout, name)) return false
      if (mac && !macLayouts.has(robot)) macLayouts.set(robot, layout)
    }
    // On macOS RobotJS posts the left-side key for a modifier flag, even
    // for right_shift etc. Release the same physical key it pressed.
    if (platform === 'darwin') name = name.replace(/^right_/, '')
    // RobotJS maps both Windows Alt keys to VK_MENU.
    if (platform === 'win32' && name === 'right_alt') name = 'alt'
    if (!down) {
      if (!heldKeys.has(code)) return false
      // Release a shared native key only after its last physical key goes up.
      if (![...heldKeys].some(([other, key]) => other !== code && key === name)) {
        robot.keyToggle(name, 'up')
      }
      heldKeys.delete(code)
      return true
    }
    // macOS sets flags on each individual key event. Other platforms
    // already carry the modifiers through from their separate key downs.
    const flags = platform === 'darwin' && !modifiers.has(name)
      ? [...heldKeys.values()].filter(k => modifiers.has(k))
      : []
    robot.keyToggle(name, 'down', flags)
    heldKeys.set(code, name)
    return true
  }

  function scroll (delta, axis) {
    // DOM pixels increase right/down, RobotJS increases left/up. X11 emits
    // a click per unit, so bound the work and accumulate small trackpad deltas.
    const unit = platform === 'linux' ? 100 : 1
    // A typical 100 px DOM wheel step is 120 Windows wheel units.
    wheel[axis] -= Math.max(-1200, Math.min(delta, 1200)) * (platform === 'win32' ? 1.2 : 1)
    const ticks = Math.trunc(wheel[axis] / unit)
    wheel[axis] -= ticks * unit
    return ticks || 0
  }

  function release () {
    for (const button of heldButtons) {
      try { robot.mouseToggle('up', button) } catch {}
    }
    for (const name of new Set([...heldKeys.values()].reverse())) {
      try { robot.keyToggle(name, 'up') } catch {}
    }
    heldButtons.clear()
    heldKeys.clear()
    wheel.fill(0)
  }

  function handle (event, layout) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return false
    const { type, code, down, button, dx, dy, x, y } = event
    try {
      if (type === 'release') {
        release()
        return true
      }
      if (type === 'key') return key(code, down, layout)
      if (!normalized(x) || !normalized(y)) return false
      if (type === 'button') {
        if (!Number.isInteger(button) || button < 0 || button > 2 || typeof down !== 'boolean') return false
        if (heldButtons.has(buttons[button]) === down) return false
      } else if (type === 'wheel') {
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false
      } else if (type !== 'move') return false

      const px = left + Math.round(x * (width - 1))
      const py = top + Math.round(y * (height - 1))
      // macOS requires drag events while a mouse button is held.
      if (!heldButtons.size) robot.moveMouse(px, py)
      else if (px !== lastX || py !== lastY) robot.dragMouse(px, py, heldButtons.values().next().value)
      lastX = px
      lastY = py
      if (type === 'button') {
        const name = buttons[button]
        // On macOS a second pair of ordinary down/up events is still two
        // single clicks. RobotJS posts the second click with clickState=2.
        if (platform === 'darwin' && down && button === 0 && event.clicks === 2) {
          robot.mouseClick('left', true)
          return true
        }
        robot.mouseToggle(down ? 'down' : 'up', name)
        if (down) heldButtons.add(name)
        else heldButtons.delete(name)
      } else if (type === 'wheel') {
        const sx = scroll(dx, 0)
        const sy = scroll(dy, 1)
        if (sx || sy) robot.scrollMouse(sx, sy)
      }
      return true
    } catch {
      // A native input call can fail even for a known key.
      return false
    }
  }

  return { handle, release }
}

module.exports = { createRemoteInput }
