import type { TerminalTheme } from '../../client/common/terminal-theme'
import type { ItermThemeSource } from '../../client/types/ipc'

const { store, pre } = window
const active = store.getActiveTheme()
active satisfies TerminalTheme
store.setTheme(1)
store.toggleThemeFavorite(active.id)
store.addTheme({ ...active, id: 2 })
store.editTheme(2, { name: 'edited', themeConfig: { blue: '#00f' } })
store.delTheme({ id: 2 })
store.fixThemes([active]) satisfies TerminalTheme[]
store.fixThemes([{ id: 'legacy', name: 'Legacy', uiThemeConfig: { main: '#123' } }])
// @ts-expect-error Adding a local theme requires both palettes.
store.addTheme({ id: 1, name: 'Incomplete' })
// @ts-expect-error Theme palettes store color strings.
store.editTheme(1, { uiThemeConfig: { text: 5 } })
// @ts-expect-error Theme selections require an ID.
store.setTheme(active)

store.themePreview = active
store.getBaseTheme().id satisfies string | number
store.getEffectiveTheme().uiThemeConfig.main?.trim()
store.needsItermTheme(store._config.theme) satisfies boolean
store.loadActiveItermTheme() satisfies Promise<void>
store.fetchItermThemes() satisfies Promise<void>
const scheme = store.itermThemes[0]
scheme.id satisfies `iterm#${string}`
scheme.tags satisfies string[]
scheme.readonly satisfies true
scheme.type satisfies 'iterm'
store.setSettingItem(scheme)
pre.runGlobalAsync('listItermThemes', scheme.id) satisfies Promise<ItermThemeSource[]>
// @ts-expect-error iTerm scheme identifiers are strings.
pre.runGlobalAsync('listItermThemes', 1)
// @ts-expect-error Legacy hosts can return raw strings.
pre.runGlobalAsync('listItermThemes').then(list => list[0].text.trim())
