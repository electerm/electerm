import equal from 'fast-deep-equal'
import generate from './uid'
import { defaultTheme } from './theme-defaults'
import { convertThemeToText, maxThemeNameLength, maxThemeTextLength } from './terminal-theme'

const themeSite = 'https://theme.electerm.org'

export function themeUrl (onlineId) {
  return onlineId ? `${themeSite}/theme/${encodeURIComponent(onlineId)}` : themeSite
}

// Community palettes become CSS variables. Accept only known color slots and
// literal colors, never arbitrary properties or CSS from a published theme.
function palette (source, defaults, allowAlpha = false) {
  const colors = {}
  let context
  for (const key of Object.keys(defaults)) {
    const raw = source?.[key] ?? defaults[key]
    if (typeof raw !== 'string' || raw.length > 64) return null
    const value = raw.trim()
    if (/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value)) {
      colors[key] = value
      continue
    }
    if (!/^(?:#[a-f\d]{4,8}|rgba?\([\d.,% ]+\))$/i.test(value) ||
        !window.CSS.supports('color', value)) return null
    // Canvas serializes opaque RGB as hex for UI contrast calculations.
    // Only the terminal palette supports translucent rgba() values.
    context ??= document.createElement('canvas').getContext('2d')
    context.fillStyle = value
    if (!allowAlpha && !context.fillStyle.startsWith('#')) return null
    colors[key] = context.fillStyle
  }
  return colors
}

function onlineTheme (item) {
  if (typeof item?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.length > maxThemeNameLength ||
      !item.uiThemeConfig?.main || !item.themeConfig?.foreground) return null
  const defaults = defaultTheme()
  const uiThemeConfig = palette(item.uiThemeConfig, defaults.uiThemeConfig)
  const themeConfig = palette(item.themeConfig, defaults.themeConfig, true)
  if (!uiThemeConfig || !themeConfig) return null
  // Match the editor's save rule so a no-op save keeps the online identity.
  themeConfig.background = uiThemeConfig.main
  if (convertThemeToText({ themeConfig, uiThemeConfig }).length > maxThemeTextLength) return null
  return {
    id: 'online#' + item.id,
    onlineId: item.id,
    type: 'online',
    readonly: true,
    name: item.name.trim().replace(/[\r\n]+/g, ' '),
    likeCount: Number.isSafeInteger(item.likeCount) ? item.likeCount : 0,
    uiThemeConfig,
    themeConfig
  }
}

export async function loadOnlineThemes (signal) {
  const response = await fetch(themeSite + '/api/themes/hot', { signal, credentials: 'omit' })
  if (!response.ok) throw new Error(response.statusText)
  const { themes } = await response.json()
  if (!Array.isArray(themes)) throw new Error('Invalid theme list')
  return themes.slice(0, 20).map(onlineTheme).filter(Boolean)
}

export function matchesOnlineTheme (saved, item) {
  return saved?.onlineId === item.onlineId && saved.name === item.name &&
    equal(saved.uiThemeConfig, item.uiThemeConfig) && equal(saved.themeConfig, item.themeConfig)
}

export function applyOnlineTheme (store, item) {
  // Reuse an unchanged copy, leaving any local edits intact.
  const saved = store.terminalThemes.find(theme => matchesOnlineTheme(theme, item))
  if (saved) return store.setTheme(saved.id)
  const id = generate()
  const { onlineId, name, themeConfig, uiThemeConfig } = item
  store.addTheme({ id, onlineId, name, themeConfig: { ...themeConfig }, uiThemeConfig: { ...uiThemeConfig } })
  store.setTheme(id)
}
