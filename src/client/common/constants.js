/**
 * constants
 */
import { isMacJs } from './platform.js'
import { defaultThemeId, defaultThemeLightId } from './theme-defaults.js'
import logoPath1Ref from '@electerm/electerm-resource/res/imgs/electerm-round-128x128.png'
import logoPath2Ref from '@electerm/electerm-resource/res/imgs/electerm.png'
import logoPath3Ref from '@electerm/electerm-resource/res/imgs/electerm-watermark.png'
export const packInfo = typeof window.et.packInfo === 'undefined' ? window.pre.packInfo : window.et.packInfo
const buildConst = (props) => {
  return props.reduce((prev, key) => {
    return {
      ...prev,
      [key]: key
    }
  }, {})
}

export const logoPath1 = logoPath1Ref.replace(/^\//, '') + '?ver=' + packInfo.version
export const logoPath2 = logoPath2Ref.replace(/^\//, '') + '?ver=' + packInfo.version
export const logoPath3 = logoPath3Ref.replace(/^\//, '') + '?ver=' + packInfo.version
export const maxEditFileSize = 1024 * 3000
export const defaultBookmarkGroupId = 'default'
export const newBookmarkIdPrefix = 'new-bookmark'
// Legacy backups may use numeric IDs. Only draft IDs carry the prefix.
export const isNewBookmarkId = id => typeof id === 'string' && id.startsWith(newBookmarkIdPrefix)
export const unexpectedPacketErrorDesc = 'Unexpected packet'
export const noTerminalBgValue = '[🚫]'
export const textTerminalBgValue = '[📝]'
export const sftpRetryInterval = 3000
export const maxBookmarkGroupTitleLength = 33
export const termControlHeight = 32
export const maxDragMove = 30
export const splitDraggerWidth = 5
export const minTerminalWidth = 90
export const minTerminalFontSize = 5
export const filePropMinWidth = 1
export const contextMenuHeight = 28
export const contextMenuWidth = 280
export const contextMenuPaddingTop = 10
export const sftpControlHeight = 42 + 30
export const sidebarWidth = 43
export const maxHistory = 50
export const maxTransport = 5
export const maxSftpHistory = 20
export const maxZoom = 8
export const minZoom = 0.5
export const extraTabWidth = 113

export const tabWidth = 160

export const tabMargin = 1

export const fileTypeMap = {
  link: 'l',
  directory: 'd'
}

export const statusMap = buildConst([
  'default',
  'success',
  'error',
  'processing',
  'warning'
])

export const terminalRemoteType = 'electerm-remote'
export const terminalRemoteLabel = 'Electerm Remote'

export const connectionMap = buildConst([
  'ssh',
  'telnet',
  'serial',
  'local',
  'web',
  'rdp',
  'vnc',
  terminalRemoteType,
  'ftp',
  'spice'
])

export const authTypeMap = buildConst([
  'password',
  'privateKey',
  'profiles'
])

export const footerHeight = 36
export const remoteMonitorBarHeight = 28
export const quickCommandBoxHeight = 180
export const shortcutBarHeight = 44
export const shortcutBarLsKey = 'shortcut-bar-buttons'
export { isWin, isMac, isMacJs } from './platform.js'
export const ctrlOrCmd = isMacJs ? 'cmd' : 'ctrl'
export const typeMap = buildConst([
  'remote',
  'local'
])

export const paneMap = buildConst([
  'ssh',
  'sftp',
  'terminal',
  'fileManager'
])

export const settingMap = buildConst([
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
])

export const staticNewItemTabs = new Set([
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

export const transferTypeMap = buildConst([
  'download',
  'upload',
  'remote',
  'local',
  'compressAndDownload',
  'compressAndUpload'
])

export const fileOperationsMap = buildConst([
  'cp',
  'mv'
])

export const terminalSshConfigType = 'ssh-config'
export const terminalWebType = 'web'
export const terminalRdpType = 'rdp'
export const terminalVncType = 'vnc'
export const terminalSerialType = 'serial'
export const terminalTelnetType = 'telnet'
export const terminalLocalType = 'local'
export const terminalFtpType = 'ftp'
export const terminalSpiceType = 'spice'
export const remoteDesktopTypes = new Set([terminalRdpType, terminalVncType, terminalSpiceType, terminalRemoteType])
// Keep the original keys for existing single-window profiles and web.
export const windowStorageKeys = new Set()
function windowKey (key) {
  const id = window.pre?.windowSlot ? key + ':' + window.pre.windowSlot : key
  windowStorageKeys.add(id)
  return id
}
export const layoutLsKey = windowKey('layout')
export const openedSidebarKey = windowKey('opened-sidebar')
export const sidebarPinnedKey = windowKey('sidebar-pinned')
export const leftSideBarOpenKey = windowKey('left-side-bar-open')
export const pinnedQuickCommandBarKey = windowKey('pinned-quick-command-bar')
export const leftSidePanelWidthKey = windowKey('left-sidebar-width')
export const rightSidebarWidthKey = windowKey('right-sidebar-width')
export const rightPanelPinnedKey = windowKey('right-panel-pinned')
export const cmdHistoryInRightPanelKey = windowKey('cmd-history-in-right-panel')
export const quickCommandsInRightPanelKey = windowKey('quick-commands-in-right-panel')
export const addPanelWidthLsKey = windowKey('addPanelWidth')
export const layoutSplitsLsKey = windowKey('layout-splits')
export const sftpDefaultSortSettingKey = windowKey('sftp-default-sort')
export const qmSortByFrequencyKey = 'qm-sort-by-frequency'
export const qmGroupByLabelKey = 'qm-group-by-label'
export const qmCollapsedLabelsKey = 'qm-collapsed-labels'

export const commonBaudRates = [
  110,
  300,
  1200,
  2400,
  4800,
  9600,
  14400,
  19200,
  38400,
  57600,
  115200
]

export const commonDataBits = [
  8, 7, 6, 5
]

export const commonStopBits = [
  1, 2
]

export const commonParities = [
  'none', 'even', 'mark', 'odd', 'space'
]

export const commonTxLineEndings = [
  { value: '\r', label: 'CR' },
  { value: '\n', label: 'LF' },
  { value: '\r\n', label: 'CR+LF' }
]

export const commonRxLineEndings = [
  { value: 'none', label: 'None' },
  { value: 'lf_to_crlf', label: 'LF→CRLF' },
  { value: 'cr_to_crlf', label: 'CR→CRLF' }
]

// backward compat alias
export const commonLineEndings = commonTxLineEndings

export const maxBatchInput = 30
export const windowControlWidth = 94
// Fallback room for Windows' native min/max/close drawn over the tab bar.
// Used when Electron cannot report the caption inset for the renderer viewport.
export const windowControlsOverlayWidthFallback = 140

// Width the native caption buttons take from the right edge of the tab bar.
// navigator.windowControlsOverlay reports the real titlebar rect, so the
// layout does not have to hardcode it (Chromium's caption buttons are 46 DIP
// each, but the OS can lay them out differently).
export const getWindowControlsOverlayWidth = () => {
  const overlay = window.navigator && window.navigator.windowControlsOverlay
  if (overlay && typeof overlay.getTitlebarAreaRect === 'function') {
    const rect = overlay.getTitlebarAreaRect()
    const width = window.innerWidth - rect.x - rect.width
    // Side-docked DevTools can leave the reported titlebar wider than the
    // renderer. Use the fallback for that case and for an empty rect.
    if (width > 0 && width < window.innerWidth) {
      return width
    }
  }
  return windowControlsOverlayWidthFallback
}
export const mobileBreakpoint = 600
// breakpoint matching the setting panel's `@media (max-width: 800px)` CSS —
// must be kept in sync with setting-wrap.styl
export const settingPanelMobileBreakpoint = 800
export const baseUpdateCheckUrls = [
  packInfo.homepage,
  'https://gitee.com/github-zxdong262/electerm/raw/gh-pages'
]
export const syncTypes = buildConst([
  'github',
  'gitee',
  'custom',
  'cloud',
  'webdav'
])
export const allowedSyncTypes = () => {
  const custom = window.et.syncTypes
  if (!Array.isArray(custom)) {
    return Object.keys(syncTypes)
  }
  const list = custom.filter(type => syncTypes[type])
  return list.length
    ? list
    : Object.keys(syncTypes)
}
export const syncTokenCreateUrls = {
  gitee: 'https://gitee.com/github-zxdong262/electerm/wikis/Create%20personal%20access%20token?sort_id=3028409',
  github: 'https://github.com/electerm/electerm/wiki/Create-personal-access-token',
  custom: 'https://github.com/electerm/electerm/wiki/Custom-sync-server',
  cloud: 'https://sync.electerm.org',
  webdav: 'https://github.com/electerm/electerm/wiki/WebDAV-sync'
}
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
export const undeletableIds = new Set([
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
export const defaultEnvLang = 'en_US.UTF-8'
export const fileActions = {
  cancel: 'cancel',
  skip: 'skip',
  skipAll: 'skipAll',
  mergeOrOverwrite: 'mergeOrOverwrite',
  rename: 'rename',
  mergeOrOverwriteAll: 'mergeOrOverwriteAll',
  renameAll: 'renameAll'
}

export const srcsSkipUpgradeCheck = [
  '.appx',
  '.snap',
  'skip-upgrade-check'
]
export { termLSPrefix } from './safe-local-storage.js'
export const batchInputLsKey = 'batch-inputs'
export const rendererTypes = {
  dom: 'dom',
  webGL: 'webGL'
}
export const expandedKeysLsKey = windowKey('expanded-keys')
export const startupWorkspaceLsKey = windowKey('startup-workspace')
export const resolutionsLsKey = 'custom-resolution-key'
export const checkedKeysLsKey = windowKey('checked-keys')
export const quickCommandLabelsLsKey = 'quick-command-label'
export const localAddrBookmarkLsKey = 'local-addr-bookmark-keys'
export const treeSortLsKey = 'tree-sort'
export const sshTunnelHelpLink = 'https://github.com/electerm/electerm/wiki/How-to-use-ssh-tunnel'
export const proxyHelpLink = 'https://github.com/electerm/electerm/wiki/proxy-format'
export const regexHelpLink = 'https://github.com/electerm/electerm/wiki/Terminal-keywords-highlight-regular-expression-exmaples'
export const connectionHoppingWikiLink = 'https://github.com/electerm/electerm/wiki/Connection-Hopping-Behavior-Change-in-electerm-since-v1.50.65'
export const aiConfigWikiLink = 'https://github.com/electerm/electerm/wiki/AI-model-config-guide'
export const installCommandHelpLink = 'https://github.com/electerm/electerm/wiki/Install-electerm-command'
export const sshKeyContentOrPathHelpLink = 'https://github.com/electerm/electerm/wiki/SSH-Key-Content-vs-Key-Path'
export const serialControlWikiLink = 'https://github.com/electerm/electerm/wiki/Serial-port-control-panel'
export const electermRemoteWikiLink = 'https://github.com/electerm/electerm/wiki/Electerm-Remote'
export const notificationWikiLink = 'https://github.com/electerm/electerm/wiki/Terminal-bell-and-notifications'

export const terminalSettingWikiLinks = {
  terminalBell: notificationWikiLink,
  unseenTabOutput: notificationWikiLink,
  disableWrap: 'https://github.com/electerm/electerm/wiki/Disable-terminal-wrapping',
  disableKeywordHighlight: regexHelpLink,
  showCmdSuggestions: 'https://github.com/electerm/electerm/wiki/Terminal-command-suggestions',
  backspaceMode: 'https://github.com/electerm/electerm/wiki/Terminal-Backspace-sequence',
  shiftEnterMode: 'https://github.com/electerm/electerm/wiki/Terminal-Shift-Enter-sequence',
  mouseEventsRequireAlt:
    'https://github.com/electerm/electerm/wiki/Mouse-events-require-alt',
  sftpPathFollowSsh:
    'https://github.com/electerm/electerm/wiki/Warning-about-sftp-follow-ssh-path-function'
}
export const aiChatModeLsKey = 'ai-chat-mode'
export const aiAutoCompressLsKey = 'ai-auto-compress'
export const lastAiChatSessionIdKey = windowKey('last-ai-chat-session-id')
export const aiTermOfUseConfirmedLsKey = 'ai-term-of-use-confirmed'
export const syncTermOfUseConfirmedLsKey = 'sync-term-of-use-confirmed'
export const modals = {
  hide: 0,
  setting: 1
}
export const instSftpKeys = [
  'connect',
  'list',
  'listPage',
  'acceptDirectory',
  'discardDirectory',
  'download',
  'upload',
  'mkdir',
  'getFolderSize',
  'getHomeDir',
  'rmdir',
  'stat',
  'lstat',
  'chmod',
  'rename',
  'rm',
  'touch',
  'readlink',
  'realpath',
  'mv',
  'cp',
  'readFile',
  'uploadClipboardImage',
  'writeFile',
  'openWithDefaultApp'
]
export const zmodemTransferPackSize = 1024 * 8
export const splitMap = {
  c1: 'c1',
  c2: 'c2',
  c3: 'c3',
  r2: 'r2',
  r3: 'r3',
  c2x2: 'c2x2',
  c1r2: 'c1r2',
  r1c2: 'r1c2'
}
export const splitMapDesc = {
  c1: 'single',
  c2: 'twoColumns',
  c3: 'threeColumns',
  r2: 'twoRows',
  r3: 'threeRows',
  c2x2: 'grid2x2',
  c1r2: 'twoRowsRight',
  r1c2: 'twoColumnsBottom'
}
export const splitConfig = {
  c1: {
    children: 1,
    handle: 0
  },
  c2: {
    children: 2,
    handle: 1
  },
  c3: {
    children: 3,
    handle: 2
  },
  r2: {
    children: 2,
    handle: 1
  },
  r3: {
    children: 3,
    handle: 2
  },
  c2x2: {
    children: 4,
    handle: 2
  },
  c1r2: {
    children: 3,
    handle: 2
  },
  r1c2: {
    children: 3,
    handle: 2
  }
}
export const syncDataMaps = {
  settings: ['config'],
  bookmarks: ['bookmarks', 'bookmarkGroups'],
  terminalThemes: ['terminalThemes'],
  quickCommands: ['quickCommands'],
  profiles: ['profiles'],
  aiConfigs: ['aiConfigs'],
  addressBookmarks: ['addressBookmarks'],
  workspaces: ['workspaces'],
  triggers: ['triggers']
}
export const terminalTypes = [
  'xterm-256color',
  'xterm-new',
  'xterm-color',
  'xterm-vt220',
  'xterm',
  'linux',
  'vt100',
  'ansi',
  'rxvt'
]
export const sshConfigLoadKey = 'ssh-config-loaded'
export const sshConfigKey = 'ignore-ssh-config'
export const connectionHoppingWarnKey = 'connectionHoppingWarnned'
export const syncServerDataKey = 'sync-server-data'
