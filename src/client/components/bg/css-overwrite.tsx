import type { TerminalBackgroundDefaults } from '../../types/bookmark-form'
import { useEffect, useRef } from 'react'
import { noTerminalBgValue, textTerminalBgValue } from '../../common/constants'
import { generateMosaicBackground } from './shapes'

type Background = Partial<TerminalBackgroundDefaults>
interface BackgroundTab extends Background {
  id: string
  tabCount: number
  terminalBackground?: Background
}

interface Props extends Background {
  configLoaded: boolean
  tabs?: readonly BackgroundTab[]
}

const themeDomId = 'css-overwrite-terminal-backgrounds'

// natural (intrinsic) width of images/electerm-watermark.png, used to keep the
// default terminal background at its original size on wide terminals
const watermarkWidth = 766

// Which background the app is painting, as one attribute on <html>. A widget
// that replaces the built-in watermark has to switch itself off the moment the
// user picks their own image, text, or nothing — and the only DOM signal for
// that is the content of the generated stylesheet, which css cannot inspect.
// With this attribute the widget stays pure css: no script in this document.
const BACKGROUND_ATTR = 'data-terminal-background'

// Every tab inherits the global image unless it has one of its own; the
// built-in watermark is painted only when nobody set anything.
function hasDefaultBackground (props: Props) {
  if (props.terminalBackgroundImagePath) {
    return false
  }
  return (props.tabs || []).every(tab => {
    const bg = tab.terminalBackground || {}
    return !bg.terminalBackgroundImagePath
  })
}

function createBackgroundStyle (imagePath?: string) {
  if (!imagePath || imagePath === '') {
    return ''
  }

  let st = ''
  const isWebImg = /^https?:\/\//.test(imagePath)
  if (imagePath === 'randomShape') {
    st = `url(${generateMosaicBackground()})`
  } else if (imagePath === 'index') {
    st = 'index'
  } else if (noTerminalBgValue === imagePath) {
    st = 'none'
  } else if (textTerminalBgValue === imagePath) {
    st = 'text'
  } else if (imagePath && !isWebImg) {
    if (!window.fs.readFileAsBase64) return ''
    return window.fs.readFileAsBase64(imagePath)
      .then(content => {
        if (content) {
          return `url(data:image;base64,${content})`
        }
        return ''
      })
      .catch(() => '')
  } else if (imagePath && isWebImg) {
    st = `url(${imagePath})`
  }
  return st
}

function createFilterStyle (props: Props, tabProps?: Background) {
  return `blur(${
    (tabProps?.terminalBackgroundFilterBlur || props.terminalBackgroundFilterBlur)
  }px) opacity(${
    Number(tabProps?.terminalBackgroundFilterOpacity || props.terminalBackgroundFilterOpacity)
  }) brightness(${
    Number(tabProps?.terminalBackgroundFilterBrightness || props.terminalBackgroundFilterBrightness)
  }) contrast(${
    Number(tabProps?.terminalBackgroundFilterContrast || props.terminalBackgroundFilterContrast)
  }) grayscale(${
    Number(tabProps?.terminalBackgroundFilterGrayscale || props.terminalBackgroundFilterGrayscale)
  })`
}

async function createStyleForTab (tab: BackgroundTab, props: Props) {
  const bg = tab.terminalBackground || {}
  const img = bg.terminalBackgroundImagePath || props.terminalBackgroundImagePath
  const st = await createBackgroundStyle(img)

  if (!st) {
    return ''
  }

  const selector = `#container .sessions .session-${tab.id} .xterm-screen::before`
  const styles = []
  if (st === 'index') {
    styles.push(
      `content: '${tab.tabCount}'`,
      'background-image: none',
      'opacity: 0.1'
    )
  } else if (st === 'text') {
    const text = bg.terminalBackgroundText || props.terminalBackgroundText || ''
    const size = bg.terminalBackgroundTextSize || props.terminalBackgroundTextSize || 48
    const color = bg.terminalBackgroundTextColor || props.terminalBackgroundTextColor || '#ffffff'
    const fontFamily = bg.terminalBackgroundTextFontFamily || props.terminalBackgroundTextFontFamily || 'monospace'
    if (text) {
      styles.push(
        `content: '${text.replace(/'/g, "\\'").replace(/\n/g, '\\A ')}'`,
        `font-size: ${size}px`,
        `color: ${color}`,
        'white-space: pre-wrap',
        'word-wrap: break-word',
        'text-align: center',
        'display: flex',
        'align-items: center',
        'justify-content: center',
        `font-family: ${fontFamily}`,
        'opacity: 0.3',
        'background-image: none'
      )
    }
  } else if (st === 'none') {
    // The [🚫] opt-out must be spelled out: this rule has a higher specificity
    // than the global one, but an empty declaration block would still let the
    // built-in default bg painted by createGlobalStyle show through.
    styles.push('background-image: none')
  } else {
    styles.push(
      `background-image: ${st}`,
      'background-position: center',
      // createGlobalStyle's built-in default bg rule carries an auto-fit
      // `background-size` (so the 766px wide watermark is not cropped on
      // narrow panes), and for the active tab it targets this very same
      // ::before. `background-size` is not reset by a rule that only sets
      // `background-image`, so it would leak onto the user's image and scale
      // it down to at most 766px, centred — a big image that used to fill the
      // pane would no longer cover it. Stating the initial value keeps user
      // images at their natural size, which is what they rendered at before
      // the auto-fit was introduced.
      // Cover mode (opt-in, per tab or global) flips that to `cover` so the
      // image fills the whole pane instead of sitting at 1:1 in the middle.
      `background-size: ${
        (tab.terminalBackground?.terminalBackgroundCoverMode ||
          props.terminalBackgroundCoverMode)
          ? 'cover'
          : 'auto'
      }`,
      `filter: ${createFilterStyle(props, tab)}`
    )
  }
  return `${selector} {
    ${styles.join(';')};
  }`
}

async function createGlobalStyle (props: Props) {
  const st = await createBackgroundStyle(props.terminalBackgroundImagePath)
  if (!st) {
    // Default terminal bg = the electerm watermark (766 x 266 natural size).
    // Without an explicit size the image is just centered at 1:1, so on narrow
    // panes (mobile / thin split columns) it gets cropped on both sides.
    // `min(100%, 766px) auto` keeps the aspect ratio and scales it down to fit
    // the pane width, while leaving the desktop rendering (= natural size)
    // untouched.
    return '#container .session-batch-active .xterm-screen::before {' +
    'background-image: url("./images/electerm-watermark.png");' +
    `background-size: min(100%, ${watermarkWidth}px) auto;` +
    '}'
  }

  const styles = []

  if (st === 'text') {
    const text = props.terminalBackgroundText || ''
    const size = props.terminalBackgroundTextSize || 48
    const color = props.terminalBackgroundTextColor || '#ffffff'
    const fontFamily = props.terminalBackgroundTextFontFamily || 'monospace'
    if (text) {
      styles.push(
        `content: '${text.replace(/'/g, "\\'").replace(/\n/g, '\\A ')}'`,
        `font-size: ${size}px`,
        `color: ${color}`,
        'white-space: pre-wrap',
        'word-wrap: break-word',
        'text-align: center',
        'display: flex',
        'align-items: center',
        'justify-content: center',
        `font-family: ${fontFamily}`,
        'opacity: 0.3',
        'background-image: none'
      )
    }
  } else if (st !== 'none' && st !== 'index') {
    styles.push(
      `background-image: ${st}`,
      'background-position: center',
      `filter: ${createFilterStyle(props)}`
    )
    if (props.terminalBackgroundCoverMode) {
      styles.push('background-size: cover')
    }
  }

  return `#container .session-batch-active .xterm-screen::before {
    ${styles.join(';')};
  }`
}

async function writeCss (props: Props, styleTag: globalThis.HTMLStyleElement) {
  const { tabs = [] } = props
  const tabStyles = await Promise.all(
    tabs
      .map(tab => createStyleForTab(tab, props))
  )
  const globalStyle = await createGlobalStyle(props)
  const allStyles = [
    globalStyle,
    ...tabStyles
  ].filter(Boolean).join('\n')
  styleTag.innerHTML = allStyles
}

export default function CssOverwrite (props: Props) {
  const { configLoaded } = props
  const styleTagRef = useRef<globalThis.HTMLStyleElement>(null)

  useEffect(() => {
    if (!configLoaded) {
      return
    }

    if (!styleTagRef.current) {
      styleTagRef.current = document.createElement('style')
      styleTagRef.current.type = 'text/css'
      styleTagRef.current.id = themeDomId
      document.body.appendChild(styleTagRef.current)
    }

    // Set before the debounced write, so a widget stylesheet keyed off it is
    // right from the first paint (see BACKGROUND_ATTR).
    document.documentElement.setAttribute(
      BACKGROUND_ATTR,
      hasDefaultBackground(props) ? 'default' : 'custom'
    )

    const style = styleTagRef.current
    const timeoutId = setTimeout(() => {
      writeCss(props, style)
    }, 100)

    return () => {
      clearTimeout(timeoutId)
    }
  }, [
    configLoaded,
    props.terminalBackgroundImagePath,
    props.terminalBackgroundCoverMode,
    props.terminalBackgroundFilterBlur,
    props.terminalBackgroundFilterOpacity,
    props.terminalBackgroundFilterBrightness,
    props.terminalBackgroundFilterContrast,
    props.terminalBackgroundFilterGrayscale,
    props.terminalBackgroundText,
    props.terminalBackgroundTextSize,
    props.terminalBackgroundTextColor,
    props.terminalBackgroundTextFontFamily,
    props.tabs
  ])

  return null
}
