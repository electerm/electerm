/**
 * ui theme functions
 */

import { defaultTheme } from '../common/theme-defaults'
import { resolveTheme } from '../common/resolve-theme.ts'
import type { TerminalTheme } from '../common/terminal-theme'

type EffectiveTheme = ReturnType<typeof resolveTheme>

export default {
  // Always read the unmodified theme here, including when a hook is active.
  getBaseTheme (): Pick<TerminalTheme, 'id' | 'themeConfig' | 'uiThemeConfig'> {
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

  getEffectiveTheme (): EffectiveTheme {
    const { store } = window
    return store.widgetTheme || resolveTheme(store.getBaseTheme())
  },

  getUiThemeConfig (): EffectiveTheme['uiThemeConfig'] {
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
