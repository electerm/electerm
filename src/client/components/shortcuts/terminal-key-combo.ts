/**
 * Turning a DOM key event into the combo string the shortcut config uses
 * (`ctrl+shift+v`, `meta+↑`, `mouseWheel`…), plus the one rule about paste
 * that the terminal applies on top of it.
 *
 * Paste is special in the alternate buffer. A full-screen app (tmux, vim,
 * less) owns the keyboard there, so a bare Ctrl+V has to reach it — vim binds
 * it to visual-block mode (#3115). Only a combo carrying an extra modifier,
 * such as Ctrl+Shift+V, is unambiguous enough to treat as paste (#4656).
 */

import { getKeyCharacter, normalizeShortcut } from './get-key-char.ts'

export type ShortcutEvent = globalThis.KeyboardEvent | globalThis.MouseEvent | globalThis.WheelEvent

// Keep one setting for the number row, while checking all nine concrete keys
// when matching an event or looking for conflicts with another binding.
export const numberedTabCombos = new Map(
  ['alt', 'ctrl', 'meta', 'ctrl+alt', 'ctrl+shift', 'shift+alt'].map(modifier => [
    modifier + '+1-9',
    Array.from({ length: 9 }, (_, i) => modifier + '+' + (i + 1))
  ])
)

/**
 * The shortcut string for this event, '' when it carries no modifier at all
 * (a plain key belongs to the running program, not to a shortcut).
 */
export function getKeyCombo (event: ShortcutEvent) {
  const { ctrlKey, shiftKey, metaKey, altKey, type } = event
  if (type === 'mousedown') return 'button' in event && event.button === 1 ? 'mouseWheel' : ''
  if (!ctrlKey && !shiftKey && !metaKey && !altKey) return ''

  let codeName = 'code' in event ? event.code : ''
  if (type === 'wheel') {
    if (!('deltaY' in event) || !event.deltaY) return ''
    codeName = event.deltaY < 0 ? 'mouseWheelUp' : 'mouseWheelDown'
  } else if (type !== 'keydown' || ('isComposing' in event && event.isComposing) ||
    event.getModifierState?.('AltGraph') ||
    /^(?:Control|Shift|Alt|Meta|OS)(?:Left|Right)$/.test(codeName)) {
    return ''
  } else if (!codeName || codeName === 'Unidentified') {
    // Windows clipboard history can send Ctrl+V without a scan code (#2725).
    // Match it before xterm turns the virtual key into 0x16.
    return ctrlKey && !shiftKey && !metaKey && !altKey && 'keyCode' in event && event.keyCode === 86
      ? 'ctrl+v'
      : ''
  }
  return (ctrlKey ? 'ctrl+' : '') +
    (metaKey ? 'meta+' : '') +
    (shiftKey ? 'shift+' : '') +
    (altKey ? 'alt+' : '') +
    getKeyCharacter(codeName).toLowerCase()
}

/**
 * A shortcut config value is a comma separated list ('ctrl+v,ctrl+shift+v').
 */
export function shortcutAlternatives (shortcut: unknown): string[] {
  if (typeof shortcut !== 'string' || !shortcut) return []
  const combos = numberedTabCombos.get(shortcut)
  if (combos) return combos
  // A literal comma key can precede the separator, as in "ctrl+,,alt+x".
  return shortcut.split(/,\s*(?=[^,\s])/).map(value => {
    const key = value.trim()
    return normalizeShortcut(key) || key
  })
}

export function matchesShortcut (combo: string, shortcut: unknown) {
  return !!combo && (combo === shortcut || shortcutAlternatives(shortcut).includes(combo))
}

/**
 * In the alternate buffer, is this combo the paste shortcut? A bare Ctrl+V is
 * not: the full-screen app owns it, so it stays a plain 0x16 to the remote.
 */
export function isAltBufferPasteCombo (combo: string, pasteShortcut: string, isMac: boolean) {
  if (!matchesShortcut(combo, pasteShortcut)) {
    return false
  }
  // Cmd+V: xterm maps it to no key at all, so the browser pastes natively and
  // the app never sees a keystroke. Nothing to route.
  if (isMac) {
    return true
  }
  return combo.includes('shift+') ||
    combo.includes('meta+') ||
    combo.includes('alt+')
}
