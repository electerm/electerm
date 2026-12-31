import { isMobileClient } from '../../common/mobile-client.js'

// Typically smaller than a keyboard, larger than the browser address bar.
const KEYBOARD_MIN = 120
const TOUCH_GRACE_MS = 3000

export function watchShortcutKeyboard (onKeyboard) {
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

  function onFocusIn (ev) {
    if (!ev.target.closest?.('.term-wrap')) return
    // Switching from a form to xterm can leave the keyboard open, with no
    // second resize. Consume the previous signal before rebasing the height.
    if (pending && window.store.inActiveTerminal) show()
    baseline = { height: vv.height, width: vv.width }
  }

  function onPointerDown (ev) {
    if (ev.pointerType === 'touch' || ev.pointerType === 'pen') {
      lastTouchAt = Date.now()
    }
  }

  function onResize () {
    pending = false
    // Rotation and split view also change the width.
    if (Math.abs(vv.width - baseline.width) >= 20 || baseline.height - vv.height <= KEYBOARD_MIN) return
    // Android shrinks the layout viewport too. Require a recent touch to
    // distinguish its keyboard from a desktop window being resized.
    const layoutShrunk = window.innerHeight < baseline.height - KEYBOARD_MIN
    if (layoutShrunk && Date.now() - lastTouchAt >= TOUCH_GRACE_MS) return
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
export function watchShortcutOffset (setOffset) {
  const vv = window.visualViewport
  if (!vv) return
  let height = 0
  let width = 0

  function sync () {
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
