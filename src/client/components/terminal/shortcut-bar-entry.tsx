/**
 * lazy entry for shortcut-bar.
 *
 * The bar compensates for the missing physical keyboard while the system
 * input panel (on-screen keyboard) is shown over a terminal. Capability
 * probes like `(pointer: coarse)` / `maxTouchPoints` are unreliable here —
 * remote-control clients and some touch-capable laptops report touch even
 * though tapping the terminal never brings up a soft keyboard.
 *
 * So instead of guessing, we react to the real signal: the soft keyboard
 * shrinking `window.visualViewport`. Until that is observed we render nothing
 * AND never import the real component, so its code (and the antd/icon deps it
 * pulls in) stays out of the main bundle on every device that doesn't
 * actually show a keyboard.
 *
 * Detection is cross-platform:
 *   - visualViewport.height always reflects the *visible* area and shrinks
 *     when the keyboard opens on BOTH iOS and Android.
 *   - the layout viewport (window.innerHeight) is what differs: iOS keeps it
 *     fixed, Android resizes it too — so the naive innerHeight−visualViewport
 *     gap works on iOS but is ~0 on Android. We therefore compare
 *     visualViewport.height against a baseline captured at the moment the
 *     terminal input is focused (i.e. before the keyboard opens), which holds
 *     the full pre-keyboard height on both platforms.
 *
 * Telling a keyboard from a desktop window resize (pure size heuristics
 * fail — dragging a window's top/bottom edge is also a height-only shrink)
 * needs one of two extra signals, checked in onResize:
 *   - an overlay-style keyboard (iOS / HarmonyOS) shrinks the visual
 *     viewport but keeps the layout viewport (window.innerHeight) full —
 *     a window resize shrinks both.
 *   - an Android-style keyboard resizes both viewports, but a soft keyboard
 *     only ever opens in response to a *touch* into the terminal — a window
 *     resized with a mouse never shows one.
 * Tablets running the desktop program still get the bar; mouse-driven
 * desktops never do.
 */

import { lazy, useEffect, useState } from 'react'
import { auto } from '@electerm/manate/react'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import { isMobileClient } from '../../common/mobile-client.ts'
import { watchShortcutKeyboard } from './shortcut-bar-keyboard.ts'
import type { ClientStore } from '../../types/platform'

const ShortcutBar = lazy(() => import('./shortcut-bar'))

function ShortcutBarEntry (props: { store: ClientStore }) {
  const { store } = props
  // opt out entirely when the user has disabled the shortcut bar in common
  // settings — bail before any listener is attached or component imported.
  const disabled = store._config.disableShortcutBar
  // follow the store's live touch state (flipped by main.jsx from real
  // pointer input — mouse → false, touch/pen → true) instead of probing screen
  // capability, which only says the screen *can* be touched, not whether the
  // user is actually using touch, so the bar reacts when a touch-capable
  // machine starts being used by touch.
  const isTouch = store.isTouchDevice
  // very old runtimes expose no visualViewport — the lazy "wait for a real
  // keyboard" signal below can never fire there, so fall back straight to the
  // touch state.
  const noVisualViewport = typeof window === 'undefined' || !window.visualViewport
  const [keyboardSeen, setKeyboardSeen] = useState(() => {
    if (noVisualViewport) {
      return !disabled && isTouch
    }
    return false
  })

  // keep the no-visualViewport fallback current as the store's touch state
  // flips at runtime; on modern engines keyboardSeen is driven by the resize
  // listener below and this never runs.
  useEffect(() => {
    if (noVisualViewport) {
      setKeyboardSeen(!disabled && isTouch)
    }
  }, [disabled, isTouch, noVisualViewport])

  // Once mounted, the bar has its own terminal focus and viewport listeners.
  const skipDetection = (disabled || keyboardSeen) && isMobileClient()
  useEffect(() => {
    if (skipDetection) return
    return watchShortcutKeyboard(() => setKeyboardSeen(true))
  }, [skipDetection])

  if (disabled || !keyboardSeen) {
    return null
  }
  return (
    <LazyBoundary>
      <PanelSuspense>
        <ShortcutBar {...props} />
      </PanelSuspense>
    </LazyBoundary>
  )
}

export default auto(ShortcutBarEntry)
