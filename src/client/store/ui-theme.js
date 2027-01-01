/**
 * ui theme functions
 */

import { defaultTheme } from '../common/theme-defaults'
import { resolveTheme } from '../common/resolve-theme.js'

export default {
  // Always read the unmodified theme here, including when a hook is active.
  getBaseTheme () {
    const { store } = window
    // A preview can come from the gallery before it has a local ID. Keep it
    // out of the saved selection and the collection watched by the database.
    const theme = store.themePreview || store.getActiveTheme()
    return {
      id: theme.id,
      themeConfig: { ...theme?.themeConfig },
      uiThemeConfig: { ...(theme?.uiThemeConfig || defaultTheme().uiThemeConfig) }
    }
  },

  getEffectiveTheme () {
    const { store } = window
    return store.widgetTheme || resolveTheme(store.getBaseTheme())
  },

  getUiThemeConfig () {
    const { store, et } = window
    const colors = store.getEffectiveTheme().uiThemeConfig
    // React mounts before initData finishes. Keep the first paint in place
    // through that render, including the Windows caption buttons.
    if (et.startupTheme && !store.configLoaded) {
      return { ...colors, ...et.startupTheme }
    }
    return { ...colors }
  }
}
