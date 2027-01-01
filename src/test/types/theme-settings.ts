import initSettingItem from '../../client/common/init-setting-item.ts'
import { leftSidebarIconIds, leftSidebarIconOptions, normalizeLeftSideBarIcons } from '../../client/common/left-sidebar-icon-defs.ts'
import { applyOnlineTheme, loadOnlineThemes, matchesOnlineTheme, themeUrl } from '../../client/common/online-themes.ts'
import {
  buildNewTheme, convertTheme, convertThemeToText, exportTheme, requiredThemeProps,
  themeFromText, validateThemeText, verifyTheme, type TerminalTheme
} from '../../client/common/terminal-theme.ts'

const draft = initSettingItem([], 'terminalThemes')
draft satisfies TerminalTheme
draft.id.toUpperCase()
exportTheme(draft)
const parsed = convertTheme(convertThemeToText(draft, true))
verifyTheme(parsed.themeConfig) satisfies string[]
buildNewTheme(parsed) satisfies TerminalTheme
// @ts-expect-error Imported text may omit its name.
parsed.name.trim()
// @ts-expect-error A parsed theme has no saved identity.
exportTheme(parsed)
// @ts-expect-error Palette values are colors.
convertThemeToText({ themeConfig: { red: 42 } })

declare const input: unknown
const valid = validateThemeText(input, requiredThemeProps)
themeFromText(convertThemeToText(valid)).themeConfig.background satisfies string | undefined
const saved = window.store.getTerminalThemes()[0]
themeUrl(saved.onlineId)
loadOnlineThemes().then(([item]) => {
  item.type satisfies 'online'
  item.readonly satisfies true
  item.likeCount.toFixed()
  matchesOnlineTheme(undefined, item) satisfies boolean
  applyOnlineTheme(window.store, item)
  applyOnlineTheme({
    terminalThemes: [saved],
    setTheme (id) { id satisfies string | number },
    addTheme (theme) { theme.name.trim() }
  }, item)
  // @ts-expect-error A local theme need not have an online ID.
  matchesOnlineTheme(item, saved)
})

initSettingItem([], 'bookmarks').title.trim()
initSettingItem([], 'quickCommands').name.trim()
initSettingItem([], 'workspaces').layout.trim()
initSettingItem([], 'bookmarkGroups') satisfies undefined
initSettingItem([{ id: 1 }], undefined).id satisfies number | undefined
// @ts-expect-error A language may be unavailable during startup.
initSettingItem([], 'aiConfigs').languageAI.trim()
// @ts-expect-error The history database isn't a settings tab.
initSettingItem([], 'history')

leftSidebarIconIds.has(leftSidebarIconOptions[0].id) satisfies boolean
normalizeLeftSideBarIcons(input) satisfies string[]
// @ts-expect-error Normalization drops non-string IDs.
normalizeLeftSideBarIcons()[0].toFixed()
// @ts-expect-error Permanently visible icons aren't customizable.
'about' satisfies typeof leftSidebarIconOptions[number]['id']
