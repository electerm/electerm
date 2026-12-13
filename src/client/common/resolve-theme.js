// The terminal follows the effective UI main color by default. Apply explicit
// terminal overrides last, even when a later hook changes the UI again.
export function resolveTheme (base, overrides = {}) {
  const uiThemeConfig = { ...base.uiThemeConfig, ...overrides.uiThemeConfig }
  const themeConfig = {
    ...base.themeConfig,
    background: uiThemeConfig.main || base.themeConfig?.background,
    ...overrides.themeConfig
  }
  return { themeConfig, uiThemeConfig }
}
