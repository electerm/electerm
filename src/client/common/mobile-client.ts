// Native mobile hosts can opt in before the first pointer event, including
// on tablets in landscape. A narrow Electron window and a pen on a desktop
// browser with a mouse as its primary pointer keep the desktop behavior.
export function isMobileClient (): boolean {
  const { et, store } = window
  if (et?.isMobileApp) return true
  if (!et?.isWebApp) return false
  if (store?.isMobile && store.isTouchDevice) return true
  return !!window.matchMedia?.('(pointer: coarse)').matches
}
