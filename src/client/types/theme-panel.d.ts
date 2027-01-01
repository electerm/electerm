import type { OnlineTheme } from '../common/online-themes'
import type { ItermTheme, StoredTheme, TerminalTheme } from '../common/terminal-theme'

// A saved copy of a gallery theme retains its onlineId but is editable.
export type ThemeItem = (StoredTheme & { type?: undefined, readonly?: boolean }) | ItermTheme | OnlineTheme

// Parsing the editor text always creates both palettes, even for legacy rows.
export type ThemeColors = Pick<TerminalTheme, 'themeConfig' | 'uiThemeConfig'>
