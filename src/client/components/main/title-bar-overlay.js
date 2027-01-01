/**
 * Windows + system title bar: the native min/max/close buttons are drawn by
 * Windows over the top-right of the tab bar (window controls overlay). Keep
 * their background/symbol colors in step with the UI theme so they blend into
 * the tabs.
 */

import { useEffect } from 'react'
import * as appWindow from '../../services/window.ts'

export default function TitleBarOverlay ({ themeConfig }) {
  const { 'main-dark': color, text: symbolColor } = themeConfig

  useEffect(() => {
    // setTitleBarOverlay throws if the overlay is off or the color does not
    // parse; neither can happen from here, but the rejection would otherwise
    // surface as an unhandled promise rejection
    appWindow.setTitleBarOverlay({ color, symbolColor })
      .catch(() => {})
  }, [color, symbolColor])

  return null
}
