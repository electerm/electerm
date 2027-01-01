/**
 * theme control
 */

import type { Identified } from './bookmark-types'
import download from '../common/download'
import sanitizeFilename from './sanitize-filename.ts'
import { defaultTheme } from './theme-defaults.ts'

interface ParsedTheme {
  name?: string
  themeConfig: Record<string, string | undefined>
  uiThemeConfig: Record<string, string | undefined>
}

export interface TerminalTheme extends ParsedTheme, Identified {
  name: string
  onlineId?: string
}

// Legacy rows may carry only one palette. A copy of the active palettes
// from a widget can also be saved without a display name.
export type StoredTheme = Identified & Partial<TerminalTheme> &
  (Pick<TerminalTheme, 'themeConfig'> | Pick<TerminalTheme, 'uiThemeConfig'>)

export interface ItermTheme extends TerminalTheme {
  id: `iterm#${string}`
  tags: string[]
  readonly: true
  type: 'iterm'
}

const e = window.translate
const terminalPrefix = 'terminal:'
export const maxThemeTextLength = 1000
export const maxThemeNameLength = 50
export const requiredThemeProps = [
  'main',
  'main-dark',
  'main-light',
  'text',
  'text-light',
  'text-dark',
  'text-disabled',
  'primary',
  'info',
  'success',
  'error',
  'warn',
  'terminal:foreground',
  'terminal:background',
  'terminal:cursor',
  'terminal:cursorAccent',
  'terminal:selectionBackground',
  'terminal:black',
  'terminal:red',
  'terminal:green',
  'terminal:yellow',
  'terminal:blue',
  'terminal:magenta',
  'terminal:cyan',
  'terminal:white',
  'terminal:brightBlack',
  'terminal:brightRed',
  'terminal:brightGreen',
  'terminal:brightYellow',
  'terminal:brightBlue',
  'terminal:brightMagenta',
  'terminal:brightCyan',
  'terminal:brightWhite'
]
export const validThemeProps = [
  ...requiredThemeProps,
  'name'
]

/**
 * build new theme
 */
export const buildNewTheme = (theme: ParsedTheme & Partial<Identified> = defaultTheme()) => {
  return Object.assign(
    theme,
    {
      id: '',
      name: e('newTheme')
    }
  )
}

/**
 * convert theme object to themeText
 */
export const convertThemeToText = (themeObj: Partial<TerminalTheme> | null = {}, withName = false) => {
  const theme = themeObj || {}
  const { themeConfig = {}, name, uiThemeConfig = {} } = theme
  const begin = withName
    ? `themeName=${name}\n`
    : ''
  const res = Object.keys(uiThemeConfig).reduce((prev, key) => {
    return prev +
      (prev ? '\n' : '') +
      key + '=' + uiThemeConfig[key]
  }, begin)
  return Object.keys(themeConfig).reduce((prev, key) => {
    return prev +
      (prev ? '\n' : '') + terminalPrefix +
      key + '=' + themeConfig[key]
  }, res)
}

/**
 * convert themeText to themeConfig object
 */
export const convertTheme = (themeTxt: string) => {
  return themeTxt.split('\n').reduce<ParsedTheme>((prev, line) => {
    let [key = '', value = ''] = line.split('=')
    key = key.trim()
    value = value.trim()
    if (!key || !value) {
      return prev
    }
    if (key === 'themeName') {
      prev.name = value.slice(0, maxThemeNameLength)
    } else {
      const isTerminal = key.startsWith(terminalPrefix)
      key = key.replace(terminalPrefix, '')
      if (key.includes('selection')) {
        key = 'selectionBackground'
      }
      if (isTerminal) {
        prev.themeConfig[key] = value
      } else {
        prev.uiThemeConfig[key] = value
      }
    }
    return prev
  }, {
    themeConfig: {},
    uiThemeConfig: {}
  })
}

export function validateThemeText (text: unknown, allowedProps: readonly string[] = validThemeProps) {
  if (typeof text !== 'string') throw new Error('Expected theme text')
  if (text.length > maxThemeTextLength) throw new Error(maxThemeTextLength + ' chars max')
  const colors = new Map<string, string | undefined>()
  const errors: string[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const [key, value] = line.split('=').map(part => part.trim())
    if (!allowedProps.includes(key)) errors.push('Not supported prop: ' + key)
    colors.set(key, value)
  }
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
  const rgba = /^rgba\(\d{1,3},\s*\d{1,3},\s*\d{1,3},\s*(0|0?\.\d+|1)\)$/
  for (const key of requiredThemeProps) {
    const color = colors.get(key)
    if (!color) {
      errors.push('Missing prop: ' + key)
    } else if (!hex.test(color) && !(key.startsWith('terminal:') && rgba.test(color))) {
      errors.push('Invalid color format for prop: ' + key)
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
  const theme = themeFromText(text)
  // Saving copies main to terminal:background, which can lengthen the text shown on reopen.
  if (convertThemeToText(theme).length > maxThemeTextLength) throw new Error(maxThemeTextLength + ' chars max')
  return theme
}

export function themeFromText (text: string) {
  const converted = convertTheme(text)
  converted.themeConfig.background = converted.uiThemeConfig.main
  return converted
}

/** Return keys missing from the default terminal palette. */
export const verifyTheme = (themeConfig: Record<string, unknown>) => {
  const keysRight = Object.keys(defaultTheme().themeConfig)
  const keys = Object.keys(themeConfig)
  const extraKeys = keys.filter(k => !keysRight.includes(k))
  return extraKeys
}

/**
 * export theme as txt
 */
export const exportTheme = (item: StoredTheme) => {
  // The form holds a snapshot. Prefer the latest saved version after edits.
  const theme = window.store.getTerminalThemes().find(t => t.id === item.id) || item
  const text = convertThemeToText(theme, true)
  download(
    `${sanitizeFilename(theme.name)}.txt`,
    text
  )
}
