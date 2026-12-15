import equal from 'fast-deep-equal'
import generate from './uid'
import { defaultTheme } from './theme-defaults'

export const themeSite = 'https://theme.electerm.org'

// Community palettes become CSS variables. Accept only known color slots and
// literal colors, never arbitrary properties or CSS from a published theme.
function palette (source, defaults) {
  const colors = {}
  for (const key of Object.keys(defaults)) {
    const value = source?.[key] ?? defaults[key]
    if (typeof value !== 'string' || value.length > 64 ||
        !/^(?:#[a-f\d]{3,8}|rgba?\([\d.,% ]+\))$/i.test(value) ||
        !window.CSS.supports('color', value)) return null
    colors[key] = value
  }
  return colors
}

function onlineTheme (item) {
  if (typeof item?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.length > 50 ||
      !item.uiThemeConfig?.main || !item.themeConfig?.foreground) return null
  const defaults = defaultTheme()
  const uiThemeConfig = palette(item.uiThemeConfig, defaults.uiThemeConfig)
  const themeConfig = palette(item.themeConfig, defaults.themeConfig)
  if (!uiThemeConfig || !themeConfig) return null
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
