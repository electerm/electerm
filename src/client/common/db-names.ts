// Keep the desktop entry independent of React and the store while it starts
// the profile read. The settings menu and sync share the same table names.
export const settingNames = [
  'setting',
  'bookmarks',
  'terminalThemes',
  'bookmarkGroups',
  'quickCommands',
  'addressBookmarks',
  'profiles',
  'widgets',
  'aiConfigs',
  'workspaces',
  'triggers'
] as const

export type SettingName = typeof settingNames[number]

export const dbNamesForSync = settingNames.filter(name => name !== 'setting' && name !== 'widgets')
export const dbNames = [
  ...dbNamesForSync,
  'history',
  'terminalCommandHistory',
  'aiChatHistory',
  'autoRunWidgets'
] as const
export const desktopDbNames = [...dbNames, 'addressBookmarksLocal'] as const

export type DbName = typeof desktopDbNames[number]
