export const windowControlWidth = 94
// Fallback room for Windows' native min/max/close drawn over the tab bar.
// Used when Electron cannot report the caption inset for the renderer viewport.
export const windowControlsOverlayWidthFallback = 140

// Width the native caption buttons take from the right edge of the tab bar.
// navigator.windowControlsOverlay reports the real titlebar rect, so the
// layout does not have to hardcode it (Chromium's caption buttons are 46 DIP
// each, but the OS can lay them out differently).
export const getWindowControlsOverlayWidth = () => {
  const overlay = window.navigator && window.navigator.windowControlsOverlay
  if (overlay && typeof overlay.getTitlebarAreaRect === 'function') {
    const rect = overlay.getTitlebarAreaRect()
    const width = window.innerWidth - rect.x - rect.width
    // Side-docked DevTools can leave the reported titlebar wider than the
    // renderer. Use the fallback for that case and for an empty rect.
    if (width > 0 && width < window.innerWidth) {
      return width
    }
  }
  return windowControlsOverlayWidthFallback
}
