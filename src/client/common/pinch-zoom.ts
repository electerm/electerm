import * as appWindow from '../services/window.ts'

const pinchThreshold = 8
const wheelIdleMs = 200
export const pinchStartEvent = 'electerm-pinch-start'

// Page zoom changes client coordinates under stationary fingers.
function distance ([a, b]: globalThis.TouchList) {
  return Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY)
}

export function installPinchZoom () {
  const { store } = window
  const controller = new AbortController()
  const capture = { capture: true, signal: controller.signal }
  let ctrlDown = false
  let pinch: { span: number, zoom: number, active: boolean } | null
  let timer: ReturnType<typeof setTimeout> | undefined

  // Preview through the normal zoom limits, then persist one percentage
  // per gesture. Read the current factor so a reset always wins.
  function commit () {
    clearTimeout(timer)
    timer = undefined
    store.zoom(Math.round(appWindow.getZoomFactor() * 100) / 100)
  }

  function wheel (e: globalThis.WheelEvent) {
    // Chromium sends a trackpad pinch as a pixel wheel with synthetic Ctrl,
    // even on mouse-driven laptops. Physical Ctrl+wheel belongs to shortcuts.
    if (!e.ctrlKey || ctrlDown || e.shiftKey || e.altKey || e.metaKey ||
      e.deltaMode !== 0 || !e.deltaY || e.defaultPrevented) return
    e.preventDefault()
    // The shortcut recorder also listens on window in the capture phase.
    e.stopImmediatePropagation()
    // Undo the current page zoom on CSS pixels before decoding Chromium's
    // -100 * log(scale). Otherwise equal pinches in and out drift apart.
    const zoom = appWindow.getZoomFactor()
    store.zoom(zoom * Math.exp(-e.deltaY * zoom / 100), false, true)
    clearTimeout(timer)
    timer = setTimeout(commit, wheelIdleMs)
  }

  function start (e: globalThis.TouchEvent) {
    finish()
    if (!store.isTouchDevice || e.touches.length !== 2) return
    // noVNC needs the whole touch sequence. Hiding only movement turns
    // a pinch into a two-finger tap and sends a remote right-click.
    if (Array.from(e.touches).some(t => (t.target as globalThis.Element)?.closest?.('.vnc-session-mount'))) return
    const span = distance(e.touches)
    if (span < pinchThreshold) return
    pinch = { span, zoom: appWindow.getZoomFactor(), active: false }
    window.addEventListener('touchmove', move, { capture: true, passive: false })
  }

  function move (e: globalThis.TouchEvent) {
    if (!pinch) return
    if (e.touches.length === 2) {
      const span = distance(e.touches)
      // Let parallel two-finger scrolling pass through to the target.
      if (!pinch.active) {
        if (Math.abs(span - pinch.span) < pinchThreshold) return
        pinch.active = true
        window.dispatchEvent(new CustomEvent(pinchStartEvent, { detail: e.touches }))
      }
      store.zoom(pinch.zoom * span / pinch.span, false, true)
    }
    // Keep xterm from scrolling by the full distance when one finger lifts.
    if (pinch.active) {
      if (e.cancelable) e.preventDefault()
      e.stopPropagation()
    }
  }

  function finish () {
    if (!pinch) return
    window.removeEventListener('touchmove', move, { capture: true })
    if (pinch.active) commit()
    pinch = null
  }

  function trackControl (e: { ctrlKey: boolean, pointerType?: string }) {
    // Control may already be held when the mouse enters this window.
    if (!e.pointerType || e.pointerType === 'mouse') ctrlDown = e.ctrlKey
  }

  function reset () {
    ctrlDown = false
    finish()
    if (timer) commit()
  }

  window.addEventListener('keydown', trackControl, capture)
  window.addEventListener('keyup', trackControl, capture)
  window.addEventListener('pointermove', trackControl, capture)
  window.addEventListener('pointerdown', trackControl, capture)
  window.addEventListener('wheel', wheel, { ...capture, passive: false })
  window.addEventListener('touchstart', start, { ...capture, passive: true })
  window.addEventListener('touchend', e => {
    if (!e.touches.length) finish()
  }, capture)
  window.addEventListener('touchcancel', finish, capture)
  window.addEventListener('blur', reset, { signal: controller.signal })
  return () => {
    reset()
    controller.abort()
  }
}
