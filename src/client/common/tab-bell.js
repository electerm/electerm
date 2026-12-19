/**
 * Decides how a tab asks for attention when its terminal rings the bell
 * (BEL, \x07) while the user is not looking at it.
 *
 * Kept free of React and the store so the rules can be unit tested.
 *
 * "visible" means the tab is the current tab of its pane: with a split
 * layout every pane shows its own current tab, so a tab shown in another
 * pane is visible too. "windowFocused" means the electerm window has focus.
 */

// Values of the terminalBell setting.
export const terminalBellModes = {
  off: 'off',
  // A bell icon on a tab that rang while not shown, until the user views it.
  tabIcon: 'tabIcon',
  // As tabIcon, plus a desktop notification when electerm is not focused.
  tabIconAndDesktop: 'tabIconAndDesktop'
}

export const defaultTerminalBellMode = terminalBellModes.tabIcon

// Browsers require a user gesture. Ask when the user enables desktop
// notifications, never from the background terminal's BEL handler.
export async function requestBellPermission (mode, Notification) {
  if (mode !== terminalBellModes.tabIconAndDesktop || Notification?.permission !== 'default') return
  try {
    await Notification.requestPermission()
  } catch {
    // The tab icon still works if the browser cannot show a prompt.
  }
}

// Unknown or missing values fall back to the default.
export function terminalBellMode (value) {
  return Object.values(terminalBellModes).includes(value)
    ? value
    : defaultTerminalBellMode
}

/**
 * The terminal on a tab rang the bell.
 * @returns {{ mark: boolean, desktop: boolean }}
 *   mark: show the bell icon on the tab until the user views it
 *   desktop: also show a desktop notification (the user is in another window)
 */
export function bellAttention ({ mode, visible, windowFocused }) {
  const m = terminalBellMode(mode)
  // A bell in the tab the user is typing in (failed tab completion, a
  // backspace at the start of the line) is not news: ignore it.
  if (m === terminalBellModes.off || (visible && windowFocused)) {
    return { mark: false, desktop: false }
  }
  return {
    mark: !visible,
    desktop: m === terminalBellModes.tabIconAndDesktop && !windowFocused
  }
}

// One desktop notification per tab per this many ms: a program that rings
// the bell in a loop must not flood the desktop.
export const bellNotifyIntervalMs = 5000

const lastBellNotify = new Map()

export function bellNotifyAllowed (tabId, now = Date.now()) {
  const last = lastBellNotify.get(tabId)
  if (last !== undefined && now - last < bellNotifyIntervalMs) {
    return false
  }
  lastBellNotify.set(tabId, now)
  return true
}

export function forgetBellNotify (tabId) {
  lastBellNotify.delete(tabId)
}
