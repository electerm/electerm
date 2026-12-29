/**
 * theme related functions
 */

import { exclude } from 'manate'
import {
  settingMap
} from '../common/constants'
import { convertTheme } from '../common/terminal-theme'
import {
  defaultTheme,
  defaultThemeLight
} from '../common/theme-defaults'

function parseItermTheme (theme) {
  // Older hosts can still supply the 1.x array of raw theme strings.
  const obj = convertTheme(theme.text ?? theme)
  return {
    ...obj,
    tags: theme.tags || [],
    id: 'iterm#' + obj.name,
    readonly: true,
    type: 'iterm'
  }
}

export default Store => {
  Store.prototype.getTerminalThemes = function () {
    const t1 = defaultTheme()
    const t2 = defaultThemeLight()
    return [
      t1,
      t2,
      ...window.store.getItems(settingMap.terminalThemes).filter(d => {
        return d && d.id !== t1.id && d.id !== t2.id
      })
    ]
  }

  Store.prototype.getActiveTheme = function () {
    const { store } = window
    const id = store._config.theme
    return store.getTerminalThemes().find(item => item.id === id) ||
      store.itermThemes.find(item => item.id === id) || defaultTheme()
  }

  Store.prototype.setTheme = function (id) {
    window.store.updateConfig({
      theme: id
    })
  }

  Store.prototype.addTheme = function (theme) {
    window.store.addItem(theme, settingMap.terminalThemes)
  }

  Store.prototype.editTheme = function (id, updates) {
    return window.store.editItem(
      id, updates, settingMap.terminalThemes
    )
  }

  Store.prototype.delTheme = function ({ id }) {
    const { store } = window
    store.delItem({ id }, settingMap.terminalThemes)
    if (store.config.theme === id) store.setTheme(defaultTheme().id)
    if (store.settingItem.id === id) store.setSettingItem(store.getActiveTheme())
    if (store.config.favoriteThemeIds?.includes(id)) {
      store.toggleThemeFavorite(id)
    }
  }

  Store.prototype.toggleThemeFavorite = function (id) {
    const { store } = window
    const ids = new Set(store.config.favoriteThemeIds)
    if (!ids.delete(id)) ids.add(id)
    store.updateConfig({ favoriteThemeIds: [...ids] })
  }

  Store.prototype.getThemeConfig = function () {
    return { ...window.store.getEffectiveTheme().themeConfig }
  }

  Store.prototype.fixThemes = function (themes) {
    return themes.map(t => {
      const d1 = defaultTheme()
      const d2 = defaultThemeLight()
      const isDefaultTheme = t.id === d1.id
      const isDefaultThemeLight = t.id === d2.id
      if (isDefaultTheme) {
        Object.assign(t, d1)
      } else if (isDefaultThemeLight) {
        Object.assign(t, d2)
      } else if (!t.uiThemeConfig) {
        t.uiThemeConfig = d1.uiThemeConfig
      }
      return t
    })
  }

  let catalogRequest
  let catalogLoaded = false

  Store.prototype.needsItermTheme = function (id) {
    return !catalogLoaded && typeof id === 'string' && id.startsWith('iterm#') &&
      !window.store.itermThemes.some(item => item.id === id)
  }

  Store.prototype.loadActiveItermTheme = async function () {
    const { store } = window
    const id = store._config.theme
    if (!store.needsItermTheme(id)) return
    if (catalogRequest) return catalogRequest
    const list = await window.pre.runGlobalAsync('listItermThemes', id)
    // A newer selection or the full gallery may have arrived during IPC.
    if (catalogLoaded || store._config.theme !== id) return
    // Older hosts ignore the ID and return the whole catalog.
    const selected = list.find(item => {
      const name = item.name ?? (item.text ?? item).match(/^themeName=(.+)$/m)?.[1]
      return 'iterm#' + name === id
    })
    if (selected) store.itermThemes = exclude([parseItermTheme(selected)])
  }

  Store.prototype.fetchItermThemes = function () {
    catalogRequest ??= window.pre.runGlobalAsync('listItermThemes')
      .then(list => {
        // Track replacement of the list, not every immutable palette and tag.
        window.store.itermThemes = exclude(list.map(parseItermTheme))
        catalogLoaded = true
      })
      .catch(err => {
        catalogRequest = null
        throw err
      })
    return catalogRequest
  }
}
