let permissionRequested = false

// A dismissed prompt leaves permission at "default". Only an explicit
// settings change should ask again during the same page lifetime.
export async function requestNotificationPermission (Notification, { once = false } = {}) {
  if (once && permissionRequested) return
  if (Notification?.permission !== 'default') return
  permissionRequested = true
  try {
    await Notification.requestPermission()
  } catch {
    // Some browsers expose the API but cannot show a permission prompt.
  }
}

export function showDesktopNotification (options, onClick) {
  if (window.Notification?.permission !== 'granted') return
  try {
    const notice = new window.Notification('electerm', options)
    notice.onclick = () => {
      // The web app has no such IPC function: ignore the failure there.
      Promise.resolve(window.pre?.runGlobalAsync?.('focusWindow')).catch(() => {})
      window.focus()
      onClick()
    }
  } catch {
    // Some mobile browsers expose Notification but reject its constructor.
  }
}
