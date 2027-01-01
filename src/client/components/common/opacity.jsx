import { useEffect } from 'react'
import * as appWindow from '../../services/window.ts'

const opacityDomId = 'opacity-style'

/**
 * Opacity component
 * Handles conditional CSS rendering based on opacity setting
 * @param {Object} props
 * @param {number} props.opacity - Opacity value from store.config
 * @param {string} props.background - active UI background
 * @returns {null}
 */
export default function Opacity ({ opacity, background }) {
  // Default to 1 if opacity is not provided.
  // window opacity is electron-only: this component is lazy-loaded and never
  // rendered (nor loaded) in web app — see main.jsx
  const currentOpacity = opacity !== undefined ? opacity : 1

  useEffect(() => {
    let styleElement = document.getElementById(opacityDomId)

    // Create style element if it doesn't exist
    if (!styleElement) {
      styleElement = document.createElement('style')
      styleElement.id = opacityDomId
      document.head.appendChild(styleElement)
    }

    // Update style content based on opacity value
    if (currentOpacity === 1) {
      styleElement.innerHTML = ''
      appWindow.setBackgroundColor(background)
    } else {
      appWindow.setBackgroundColor(null)
      styleElement.innerHTML = `
        html {
          background: transparent !important;
        }
        body {
          background: transparent !important;
        }
        #outside-context {
          opacity: ${currentOpacity} !important;
        }
      `
    }

    // Cleanup function
    return () => {
      const styleElement = document.getElementById(opacityDomId)
      if (styleElement) {
        document.head.removeChild(styleElement)
      }
    }
  }, [currentOpacity, background])

  return null
}
