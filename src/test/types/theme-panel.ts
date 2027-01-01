import { createElement } from 'react'
import { buildNewTheme, convertTheme } from '../../client/common/terminal-theme.ts'
import { applyOnlineTheme, type OnlineTheme } from '../../client/common/online-themes.ts'
import type { SettingsTabProps } from '../../client/components/setting-panel/setting-modal.tsx'
import OnlineThemes from '../../client/components/theme/online-themes.tsx'
import ThemeForm from '../../client/components/theme/theme-form.tsx'
import ThemeList from '../../client/components/theme/theme-list.tsx'
import { themeName } from '../../client/components/theme/theme-list-item.tsx'
import { matchesTheme } from '../../client/components/theme/theme-filter.tsx'
import ThemeEditor from '../../client/components/theme/theme-editor.tsx'
import ThemeAiEditor from '../../client/components/theme/theme-ai-editor.tsx'

const { store } = window
const legacy = { id: 1, themeConfig: { blue: '#00f' } }
const form = { store, applied: false }
createElement(ThemeForm, { ...form, formData: legacy })
createElement(ThemeForm, { ...form, formData: buildNewTheme() })
createElement(ThemeForm, { ...form, formData: store.itermThemes[0] })
themeName(legacy).toLowerCase()
matchesTheme(legacy, ['dark']) satisfies boolean
matchesTheme(store.itermThemes[0], ['linux', 'light']) satisfies boolean
// @ts-expect-error The form expects at least one palette.
createElement(ThemeForm, { ...form, formData: { id: 'only-id' } })
// @ts-expect-error An online selection requires the gallery metadata.
createElement(ThemeForm, { ...form, formData: { ...legacy, type: 'online' } })

declare const tab: Extract<SettingsTabProps, { settingTab: 'terminalThemes' }>
createElement(ThemeList, { ...tab.listProps, active: legacy, favoriteIds: [1, '1'] })
// @ts-expect-error Favorites contain IDs, not palette objects.
createElement(ThemeList, { ...tab.listProps, favoriteIds: [legacy] })
createElement(OnlineThemes, {
  store,
  current: legacy,
  onClickItem: item => {
    item satisfies OnlineTheme
    applyOnlineTheme(store, item)
    createElement(ThemeForm, { ...form, formData: item })
  }
})

const colors = convertTheme('main=#123')
createElement(ThemeEditor, {
  colors,
  disabled: false,
  onChange: (color, name) => { colors.themeConfig[name] = color }
})
createElement(ThemeAiEditor, { disabled: false, onChange: text => convertTheme(text) })
// @ts-expect-error The picker receives both parsed palettes.
createElement(ThemeEditor, { colors: legacy, disabled: true, onChange: () => {} })
