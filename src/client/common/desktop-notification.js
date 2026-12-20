// Call from a user gesture, never when a background task finishes.
export async function requestNotificationPermission (Notification) {
  if (Notification?.permission !== 'default') return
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
