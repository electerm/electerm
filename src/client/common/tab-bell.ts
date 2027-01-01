/**
 * Decides how a tab asks for attention when its terminal rings the bell
 * (BEL, \x07) or sends a notification message (OSC 9, OSC 777) while the user
 * is not looking at it.
 *
 * Kept free of React and the store so the rules can be unit tested.
 *
 * "visible" means the tab is the current tab of its pane: with a split
 * layout every pane shows its own current tab, so a tab shown in another
 * pane is visible too. "windowFocused" means the electerm window has focus.
 */

import { requestNotificationPermission, type NotificationApi } from './desktop-notification.ts'

// Values of the terminalBell setting.
export const terminalBellModes = {
  off: 'off',
  // A bell icon on a tab that rang while not shown, until the user views it.
  tabIcon: 'tabIcon',
  // As tabIcon, plus a desktop notification when electerm is not focused.
  tabIconAndDesktop: 'tabIconAndDesktop'
} as const

type TerminalBellMode = typeof terminalBellModes[keyof typeof terminalBellModes]

interface BellState {
  mode?: unknown
  visible: boolean
  windowFocused: boolean
}

export const defaultTerminalBellMode = terminalBellModes.tabIcon

// Browsers require a user gesture. Ask when the user enables desktop
// notifications, never from the background terminal's BEL handler.
export function requestBellPermission (mode: unknown, Notification: NotificationApi | undefined) {
  if (mode !== terminalBellModes.tabIconAndDesktop) return
  return requestNotificationPermission(Notification)
}

// Unknown or missing values fall back to the default.
export function terminalBellMode (value: unknown) {
  return Object.values(terminalBellModes).includes(value as TerminalBellMode)
    ? value as TerminalBellMode
    : defaultTerminalBellMode
}

/**
 * The terminal on a tab rang the bell.
 * @returns {{ mark: boolean, desktop: boolean }}
 *   mark: show the bell icon on the tab until the user views it
 *   desktop: also show a desktop notification (the user is in another window)
 */
export function bellAttention ({ mode, visible, windowFocused }: BellState) {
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
// the bell in a loop must not flood the desktop. A program may ring the bell
// just before it sends its message, so the first message after a plain bell
// passes and takes that notification's place.
export const bellNotifyIntervalMs = 5000

const lastBellNotify = new Map<string, { time: number, hasMessage: boolean }>()

export function bellNotifyAllowed (tabId: string, now = Date.now(), hasMessage = false) {
  const last = lastBellNotify.get(tabId)
  const addsMessage = hasMessage && !last?.hasMessage
  if (last && now - last.time < bellNotifyIntervalMs && !addsMessage) {
    return false
  }
  lastBellNotify.set(tabId, { time: now, hasMessage })
  return true
}

export function forgetBellNotify (tabId: string) {
  lastBellNotify.delete(tabId)
}
