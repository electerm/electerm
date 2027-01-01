import type { DataId } from './bookmark-types'
import { settingMap, webAppHiddenSettings } from './constants/settings.ts'
import { noTerminalBgValue, textTerminalBgValue } from './constants/terminal.ts'
import { isWin } from './platform.ts'

export const commonSettingToggles = [
  'autoRefreshWhenSwitchToSftp',
  'showHiddenFilesOnSftpStart',
  'moveLocalFilesToTrash',
  'screenReaderMode',
  'disableConnectionHistory',
  'disableTransferHistory',
  'checkUpdateOnStart',
  'useSystemTitleBar',
  'confirmBeforeExit',
  'confirmBeforeCloseTab',
  'hideIP',
  'disableDeveloperTool',
  'switchTabOnHover',
  'doubleClickToOpenBookmark',
  'disableTabIndex',
  'onlyShowTitleInTab',
  'disableShortcutBar',
  'autoDistributeTabsWhenLayoutChange',
  'debug'
] as const

export const terminalSettingToggles = [
  'cursorBlink',
  'scrollOnEraseInDisplay',
  'rightClickSelectsWord',
  'mouseEventsRequireAlt',
  'copyWhenSelect',
  'disableConfirmForLargeClipboardContent',
  'ctrlOrMetaOpenTerminalLink',
  'sftpPathFollowSsh',
  'sshSftpSplitView',
  'showCmdSuggestions',
  'autoReconnectTerminal',
  'restoreTerminalSessionOnReload',
  'useTerminalControlledTitle'
] as const

export function isSettingAvailable (name: string) {
  return !(window.et.isWebApp && webAppHiddenSettings.includes(name)) &&
    !(isWin && name === 'useSystemTitleBar')
}

interface UiTheme {
  id: DataId
  name: string
  uiThemeConfig: Record<string, string | undefined>
}

export function uiThemes<T extends Partial<UiTheme>> (store: {
  getSidebarList(type: typeof settingMap.terminalThemes): readonly T[]
}) {
  return store.getSidebarList(settingMap.terminalThemes)
    .filter((d): d is T & UiTheme => !!(d.id && d.name && d.uiThemeConfig))
}

export const cursorStyles = [
  { id: 'block', title: '▊' },
  { id: 'underline', title: '_' },
  { id: 'bar', title: '|' }
] as const
export const backspaceModes = ['^?', '^H'] as const
export const keywordColors = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const

export function backgroundOptions (e: typeof window.translate, isGlobal?: boolean) {
  const options = [
    { value: '', desc: e('default') },
    { value: noTerminalBgValue, desc: e('noTerminalBg') },
    { value: textTerminalBgValue, desc: `📝 ${e('editWithTextEditor')}` }
  ]
  if (isGlobal) {
    options.push(
      { value: 'index', desc: e('tabNumber') },
      { value: 'randomShape', desc: `🎨 ${e('randomShape')}` }
    )
  }
  return options
}

export const syncIntervalOptions = (e: typeof window.translate) => [
  { value: 0, label: e('autoSyncOnChange') },
  { value: 5, label: '5 ' + e('minutes') },
  { value: 10, label: '10 ' + e('minutes') },
  { value: 15, label: '15 ' + e('minutes') },
  { value: 30, label: '30 ' + e('minutes') },
  { value: 60, label: '1 ' + e('hours') },
  { value: 120, label: '2 ' + e('hours') },
  { value: 360, label: '6 ' + e('hours') },
  { value: 720, label: '12 ' + e('hours') },
  { value: 1440, label: '24 ' + e('hours') }
]

export const syncDirectionOptions = (e: typeof window.translate) => [
  { value: 'upload' as const, label: e('uploadSettings') },
  { value: 'download' as const, label: e('downloadSettings') }
]
