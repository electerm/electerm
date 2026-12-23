/**
 * ui theme
 */

import { useLayoutEffect, useRef } from 'react'
import eq from 'fast-deep-equal'
import isColorDark from '../../common/is-color-dark'
import { darker } from '../../common/ui-theme-color.mjs'

const themeDomId = 'theme-css'

function buildTheme (themeConfig) {
  const keys = Object.keys(themeConfig || {})
  const themeCss = keys.map(key => {
    const val = themeConfig[key]
    if (key === 'primary') {
      const contrast = isColorDark(val) ? '#fff' : '#000'
      return `--${key}-contrast: ${contrast};\n--${key}: ${val};`
    } else if (key === 'main') {
      const darkerMain = darker(val, 0.3)
      const lighterMain = darker(val, -0.3)
      return `--${key}-darker: ${darkerMain};\n--${key}-lighter: ${lighterMain};\n--${key}: ${val};`
    }
    return `--${key}: ${val};`
  }).join('\n')
  return themeCss ? `:root {\n${themeCss}\n}\n` : ''
}

export default function UiTheme (props) {
  const { themeConfig } = props

  const prevRef = useRef(null)

  useLayoutEffect(() => {
    if (eq(prevRef.current, themeConfig)) return
    document.getElementById(themeDomId).textContent = buildTheme(themeConfig)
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
