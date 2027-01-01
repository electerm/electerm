/**
 * ui theme
 */

import { useLayoutEffect } from 'react'

const themeDomId = 'custom-css'

export default function CustomCss (props: { configLoaded: boolean, customCss?: string }) {
  const { customCss, configLoaded } = props

  useLayoutEffect(() => {
    if (configLoaded) {
      const style = document.getElementById(themeDomId)
      if (style) {
        const safeCss = (customCss || '').replace(/@import/gi, '#')
        style.innerHTML = safeCss
      }
    }
  }, [customCss, configLoaded])

  return null
}
