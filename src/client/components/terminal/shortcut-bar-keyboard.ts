import { isMobileClient } from '../../common/mobile-client.ts'

// Typically smaller than a keyboard, larger than the browser address bar.
const KEYBOARD_MIN = 120
const TOUCH_GRACE_MS = 3000

export function watchShortcutKeyboard (onKeyboard: () => void) {
  const vv = window.visualViewport
  if (!vv) return

  let baseline = { height: vv.height, width: vv.width }
  let lastTouchAt = 0
  let pending = false

  function show () {
    pending = false
    onKeyboard()
    // The bar loads asynchronously and will miss the initial focus event.
    const { store } = window
    if (store.inActiveTerminal) store.shortcutBarVisible = true
  }

  const onFocusIn = (ev: globalThis.FocusEvent) => {
    const el = ev.target
    if (!el || !('closest' in el) || typeof el.closest !== 'function' || !el.closest('.term-wrap')) return
    // A form can hand focus to xterm with no further resize. Rotation
    // invalidates the old baseline, but an overlay keyboard still covers
    // part of the new layout. Exclude a zoomed visual viewport.
    const overlay = isMobileClient() && (vv.scale ?? 1) === 1 &&
      Math.abs(window.innerWidth - vv.width) < 20 && window.innerHeight - vv.height > KEYBOARD_MIN
    if ((pending || overlay) && window.store.inActiveTerminal) show()
    baseline = { height: vv.height, width: vv.width }
  }

  function onPointerDown (ev: globalThis.PointerEvent) {
    if (ev.pointerType === 'touch' || ev.pointerType === 'pen') {
      lastTouchAt = Date.now()
    }
  }

  const onResize = () => {
    if (Math.abs(vv.width - baseline.width) >= 20) {
      // On Android there is no overlay gap to sample after rotation.
      // If the new width matches the old full height (allow for browser
      // chrome), use the old width to check whether the keyboard stayed up.
      if (!pending || (vv.scale ?? 1) !== 1 || Math.abs(vv.width - baseline.height) >= KEYBOARD_MIN) {
        pending = false
        return
      }
      baseline = { height: baseline.width, width: vv.width }
    }
    if (baseline.height - vv.height <= KEYBOARD_MIN) {
      pending = false
      return
    }
    // Android resizes the layout like a desktop window. Require a touch
    // when the keyboard opens, but it may change height much later.
    const layoutShrunk = window.innerHeight < baseline.height - KEYBOARD_MIN
    if (!pending && layoutShrunk && Date.now() - lastTouchAt >= TOUCH_GRACE_MS) return
    // A modal or search field can have focus over an active terminal.
    // Avoid importing and mounting the bar during those keyboard animations.
    if (isMobileClient() && (!window.store.inActiveTerminal || !document.activeElement?.closest('.term-wrap'))) {
      pending = true
      return
    }
    show()
  }

  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('pointerdown', onPointerDown)
  vv.addEventListener('resize', onResize)
  return () => {
    document.removeEventListener('focusin', onFocusIn)
    document.removeEventListener('pointerdown', onPointerDown)
    vv.removeEventListener('resize', onResize)
  }
}

// Called on mount and when a hidden mobile bar returns. The keyboard may
// already have shifted the visual viewport by then.
export function watchShortcutOffset (setOffset: (offset: number) => void) {
  const vv = window.visualViewport
  if (!vv) return
  let height = 0
  let width = 0

  const sync = () => {
    // A pinch can shrink and pan the viewport while the bar is hidden.
    // Wait for normal scale before sampling the keyboard offset again.
    if ((vv.scale ?? 1) !== 1 && isMobileClient()) {
      setOffset(0)
      return
    }
    if (vv.offsetTop <= 1 || (!width && isMobileClient())) {
      height = window.innerHeight
      width = vv.width
    }
    const sameWidth = Math.abs(vv.width - width) < 20
    const covered = sameWidth ? height - vv.height - vv.offsetTop : 0
    setOffset(covered > KEYBOARD_MIN ? Math.ceil(covered) : 0)
  }

  sync()
  vv.addEventListener('resize', sync)
  vv.addEventListener('scroll', sync)
  window.addEventListener('resize', sync)
  return () => {
    vv.removeEventListener('resize', sync)
    vv.removeEventListener('scroll', sync)
    window.removeEventListener('resize', sync)
  }
}
