/**
 * ui theme functions
 */

import { defaultTheme } from '../common/theme-defaults'
import { resolveTheme } from '../common/resolve-theme.js'

export default Store => {
  // Always read the unmodified theme here, including when a hook is active.
  Store.prototype.getBaseTheme = function () {
    const { store } = window
    const id = store._config.theme
    // Only snapshot the selected palette. The sidebar list deep-copies
    // hundreds of bundled themes, even when the default theme is active.
    const theme = store.getTerminalThemes().find(d => d.id === id) ||
      store.itermThemes.find(d => d.id === id)
    return {
      id,
      themeConfig: { ...theme?.themeConfig },
      uiThemeConfig: { ...(theme?.uiThemeConfig || defaultTheme().uiThemeConfig) }
    }
  }

  Store.prototype.getEffectiveTheme = function () {
    const { store } = window
    return store.widgetTheme || resolveTheme(store.getBaseTheme())
  }

  Store.prototype.getUiThemeConfig = function () {
    return { ...window.store.getEffectiveTheme().uiThemeConfig }
  }
}
