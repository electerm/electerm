type Colors = Record<string, string | undefined>

interface Theme {
  themeConfig?: Colors
  uiThemeConfig?: Colors
}

// The terminal follows the effective UI main color by default. Apply explicit
// terminal overrides last, even when a later hook changes the UI again.
export function resolveTheme (base: Theme, overrides: Theme = {}) {
  const uiThemeConfig = { ...base.uiThemeConfig, ...overrides.uiThemeConfig }
  // UiTheme publishes these keys as CSS variables. Only set the terminal
  // variable for an explicit override so local --main rules still work.
  if (overrides.themeConfig?.background) {
    uiThemeConfig['terminal-background'] = overrides.themeConfig.background
  }
  const themeConfig: Colors = {
    ...base.themeConfig,
    background: uiThemeConfig.main || base.themeConfig?.background,
    ...overrides.themeConfig
  }
  return { themeConfig, uiThemeConfig }
}
