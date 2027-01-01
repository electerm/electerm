/**
 * ui theme
 */

import { useLayoutEffect, useRef } from 'react'
import eq from 'fast-deep-equal'
import type { TerminalTheme } from '../../common/terminal-theme'
import isColorDark from '../../common/is-color-dark'
import { darker } from '../../common/ui-theme-color.mts'

const themeDomId = 'theme-css'

type UiThemeConfig = TerminalTheme['uiThemeConfig']

export interface UiThemeProps {
  themeConfig: UiThemeConfig
}

function buildTheme (themeConfig: UiThemeConfig) {
  const keys = Object.keys(themeConfig || {})
  const themeCss = keys.map(key => {
    const val = themeConfig[key]
    if (key === 'primary') {
      const contrast = isColorDark(val) ? '#fff' : '#000'
      return `--${key}-contrast: ${contrast};\n--${key}: ${val};`
    } else if (key === 'main' && val !== undefined) {
      const darkerMain = darker(val, 0.3)
      const lighterMain = darker(val, -0.3)
      return `--${key}-darker: ${darkerMain};\n--${key}-lighter: ${lighterMain};\n--${key}: ${val};`
    }
    return `--${key}: ${val};`
  }).join('\n')
  return themeCss ? `:root {\n${themeCss}\n}\n` : ''
}

export default function UiTheme (props: UiThemeProps) {
  const { themeConfig } = props

  const prevRef = useRef<UiThemeConfig | null>(null)

  useLayoutEffect(() => {
    if (eq(prevRef.current, themeConfig)) return
    const style = document.getElementById(themeDomId)
    if (!style) return
    style.textContent = buildTheme(themeConfig)
    if (!prevRef.current) {
      // Release the loading page's inline colors once the stylesheet is ready.
      for (const key of Object.keys(window.et.startupTheme || {})) {
        document.documentElement.style.removeProperty('--' + key)
      }
    }
    prevRef.current = themeConfig
  }, [themeConfig])

  return null
}
