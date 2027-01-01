import { buildConst } from '../build-const.ts'
import { settingNames, type SettingName } from '../db-names.ts'
import { defaultThemeId, defaultThemeLightId } from '../theme-defaults.ts'
import { defaultBookmarkGroupId } from './bookmark.ts'

export const settingMap = buildConst(settingNames)

export const staticNewItemTabs: ReadonlySet<string> = new Set<SettingName>([
  'terminalThemes',
  'aiConfigs',
  'quickCommands',
  'profiles',
  'triggers'
])

export const infoTabs = buildConst([
  'info',
  'deps',
  'env',
  'os',
  'log',
  'cmd'
])

export const settingSyncId = 'setting-sync'
export const settingRemoteId = 'setting-electerm-remote'
export const settingTerminalId = 'setting-terminal'
export const settingAIId = 'setting-ai'
export const settingShortcutsId = 'setting-shortcuts'
export const settingCommonId = 'setting-common'
export const settingPasswordsId = 'setting-passwords'

// Built in items the user is not allowed to delete: the two settings tabs,
// the default bookmark group and the two built in terminal themes.
// Keep this an explicit id list. A prefix test like `id.startsWith('default')`
// would also cover user facing seeds (default quick commands, default local
// terminal bookmarks) that the user must be able to remove.
export const undeletableIds: ReadonlySet<string | number> = new Set([
  settingSyncId,
  settingCommonId,
  defaultBookmarkGroupId,
  defaultThemeId,
  defaultThemeLightId
])

// settings that only apply to the desktop (electron) app,
// hidden when window.et.isWebApp is true
export const webAppHiddenSettings = [
  'moveLocalFilesToTrash',
  'hotkey',
  'opacity',
  'useSystemTitleBar',
  'checkUpdateOnStart',
  'disableDeveloperTool'
]

export const modals = {
  hide: 0,
  setting: 1
} as const
