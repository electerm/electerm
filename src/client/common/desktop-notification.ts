import { isMac, isWin } from './platform.ts'
import * as appWindow from '../services/window.ts'

export type NotificationApi = Pick<typeof globalThis.Notification, 'permission' | 'requestPermission'>

let permissionRequested = false

// A dismissed prompt leaves permission at "default". Only an explicit
// settings change should ask again during the same page lifetime.
export async function requestNotificationPermission (Notification: NotificationApi | undefined, { once = false } = {}) {
  if (once && permissionRequested) return
  if (Notification?.permission !== 'default') return
  permissionRequested = true
  try {
    await Notification.requestPermission()
  } catch {
    // Some browsers expose the API but cannot show a permission prompt.
  }
}

// Linux desktops read the body as markup, and Electron passes it on unescaped,
// so text could turn into links or images. Browsers escape it themselves.
export function plainTextBody (body: string, isLinuxApp = !isWin && !isMac && !window.et?.isWebApp) {
  return isLinuxApp
    ? body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    : body
}

// options.body is plain text.
export function showDesktopNotification (options: globalThis.NotificationOptions & { body: string }, onClick: () => void) {
  if (window.Notification?.permission !== 'granted') return
  try {
    const notice = new window.Notification('electerm', { ...options, body: plainTextBody(options.body) })
    notice.onclick = () => {
      // The web app has no such IPC function: ignore the failure there.
      Promise.resolve(appWindow.focusWindow()).catch(() => {})
      window.focus()
      onClick()
    }
  } catch {
    // Some mobile browsers expose Notification but reject its constructor.
  }
}
