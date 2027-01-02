/**
 * init static state
 */
import {
  settingMap,
  defaultBookmarkGroupId,
  fileOperationsMap,
  syncTypes,
  type SyncType,
  infoTabs,
  openedSidebarKey,
  sidebarPinnedKey,
  leftSideBarOpenKey,
  pinnedQuickCommandBarKey,
  sftpDefaultSortSettingKey,
  batchInputLsKey,
  expandedKeysLsKey,
  checkedKeysLsKey,
  localAddrBookmarkLsKey,
  leftSidePanelWidthKey,
  rightSidebarWidthKey,
  rightPanelPinnedKey,
  cmdHistoryInRightPanelKey,
  quickCommandsInRightPanelKey,
  addPanelWidthLsKey,
  qmSortByFrequencyKey,
  qmGroupByLabelKey,
  qmCollapsedLabelsKey,
  resolutionsLsKey,
  syncServerDataKey,
  splitMap,
  layoutLsKey,
  lastAiChatSessionIdKey,
  aiAutoCompressLsKey,
  mobileBreakpoint
} from '../common/constants'
import * as ls from '../common/safe-local-storage'
import { exclude } from '@electerm/manate'
import initSettingItem from '../common/init-setting-item'
import { loadLayoutSplits } from './layout'
import * as appWindow from '../services/window.ts'
import type { AIConfig } from '../components/ai/ai-config-props'
import type { AIContextInfo } from '../components/ai/ai-context'
import type { ChatEntry } from './ai-chat'
import type { InstalledWidget, WidgetInstance, AutoRunWidget } from '../types/widgets'
import type { DataId, Identified } from '../common/bookmark-types'
import type { SettingName } from '../common/db-names'
import type { TriggerInput } from './trigger'
import type { FileTransfer, TransferHistory, TransferTab } from '../models/transfer'
import type { bookmarkCommandLabel, stepDelay } from '../common/quick-command-steps'
import type { resolveTheme } from '../common/resolve-theme'
import type { ItermTheme, StoredTheme } from '../common/terminal-theme'
import type { Tunnel } from '../types/bookmark-form'
import type { Endpoint, Profile, UncheckedEndpoint } from '../models/profile'
import type { StoredWorkspace } from './workspace'
import type { ActiveRemoteSession, HostPreferences, PasswordMode, RemoteInvitation, RemoteLimit, RemoteStep, TrustedServer } from '../types/remote-desktop'
import type { StoreConfig } from '../types/platform'
import type { CopiedRemoteFiles } from '../types/sftp-view'

const e = window.translate

// Narrow the remaining record types as their individual features are migrated.
export type StoreRecord = Record<string, unknown>
export type BookmarkId = DataId

export interface AddressBookmark extends Identified {
  addr: string
  host: string
  isGlobal?: boolean
}

// Older tables can contain leaf groups with no child list.
export interface StoredBookmarkGroup extends Identified {
  level?: number
  icon?: unknown
  title?: string
  color?: string
  bookmarkIds: BookmarkId[]
  bookmarkGroupIds?: BookmarkId[]
}

export interface BookmarkGroup extends StoredBookmarkGroup {
  bookmarkGroupIds: BookmarkId[]
}

type SavedCommand = Parameters<typeof bookmarkCommandLabel>[0]
export type CommandStep = Parameters<typeof stepDelay>[0]

// The store edits concrete steps. The runner also accepts sparse, readonly input.
export interface QuickCommand extends SavedCommand {
  commands?: CommandStep[]
  labels?: string[]
  clickCount?: number
  shortcut?: string
  isRecorded?: boolean
}

export interface Bookmark extends Endpoint {
  terminalBackground?: Partial<import('../types/bookmark-form').TerminalBackgroundDefaults>
  id: BookmarkId
  hasHopping?: boolean
  quickCommands?: QuickCommand[]
  triggers?: TriggerInput[]
}

// addTab normalizes these fields before a tab enters the store. Protocols
// supply additional fields, and local tabs may have no explicit type.
export interface StoreTab extends Bookmark {
  autoReConnect?: number
  remoteRoom?: string
  remoteFingerprint?: string
  id: string
  batch: number
  triggerOverrides?: Partial<Record<DataId, boolean>>
  tabCount: number
  from?: string
  srcId?: BookmarkId
  titleTemp?: string
  isEditting?: boolean
  sshTunnelResults?: {
    id?: DataId
    sshTunnel: Tunnel
    temporary?: boolean
    status?: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
    error?: string
  }[]
  autoTitle?: boolean
  oscTitle?: string
  sftpCreated?: boolean
  _reloadState?: { cwd?: string, screen?: string }
  isTransporting?: boolean
  isPinned?: boolean
  keepaliveEnabled?: boolean
  mcpStatus?: string
  status: string
  pane: string
  enableSftp?: boolean
  sshSftpSplitView?: boolean
}

export interface TerminalInfoData {
  pid: string
  id: string
  logName: string
  // Terminal.isRemote() returns the host. Local info can omit it after a deep copy.
  isRemote?: StoreTab['host']
  isActive: boolean
}

export interface HistoryEntry {
  id: DataId
  tab?: Partial<StoreTab>
  time?: number
  count?: number
}

interface UpgradeInfo extends StoreRecord {
  error?: string
  remoteVersion?: string
  releaseInfo?: Awaited<ReturnType<typeof import('../common/update-check').getLatestReleaseInfo>>
  canAutoUpgrade?: string | boolean
  showUpgradeModal?: boolean
  upgradePercent?: number
  checkingRemoteVersion?: boolean
  shouldUpgrade?: boolean
  upgrading?: boolean
  noUpdateMessage?: string
  noUpdateMessageExpires?: number
}

interface TabActivity {
  type: 'feed' | 'password'
  timer?: ReturnType<typeof setTimeout>
  at?: number
}

type SortSetting = Record<'local' | 'remote', { prop: string, direction: string }>
type SyncStatus = Partial<Record<SyncType, StoreRecord>>

export interface RunningCommand {
  name?: string
  index: number
  total: number
  waitFor?: string
  asking?: boolean
  count: number
}

export interface CommandPrompt {
  id: string
  name?: string
  label: string
  hidden: boolean
  multi: boolean
  shared: boolean
  tabTitle: string
}

// The persisted shape produced by normalizeTrigger in trigger.ts.
export interface Trigger extends Identified {
  name: string
  enabled: boolean
  match: { type: 'regex' | 'text', value: string, caseSensitive: boolean }
  action: { type: 'notify' | 'send', value: string }
  sendEnter: boolean
  mode: 'repeat' | 'once' | 'cooldown'
  cooldownMs: number
}

// Interfaces such as StoredTheme do not have an arbitrary string index.
type SettingItem = (StoreRecord | StoredTheme | StoredBookmarkGroup | Trigger | QuickCommand) & Partial<Identified>

function getDefaultBookmarkGroups (bookmarks: readonly Identified[]): (string | StoredBookmarkGroup)[] {
  return [
    JSON.stringify({
      title: e(defaultBookmarkGroupId),
      id: defaultBookmarkGroupId,
      bookmarkIds: bookmarks.map(d => d.id),
      color: '#0088cc'
    })
  ]
}

export function initWindowState () {
  const layout = ls.getItem(layoutLsKey) || splitMap.c1
  // far-left icon bar is open by default; once the user toggles it, honor the
  // saved preference ('true'/'false') from localStorage.
  const storedSideBarOpen = ls.getItem(leftSideBarOpenKey)
  const leftSideBarOpen = storedSideBarOpen === '' ? true : storedSideBarOpen === 'true'
  return {
    expandedKeys: ls.getItemJSON(expandedKeysLsKey, [
      defaultBookmarkGroupId
    ]) as BookmarkId[],
    checkedKeys: ls.getItemJSON(checkedKeysLsKey, []) as BookmarkId[],
    currentChatSessionId: ls.getItem(lastAiChatSessionIdKey),
    sftpSortSetting: ls.getItemJSON(sftpDefaultSortSettingKey, {
      local: {
        prop: 'modifyTime',
        direction: 'desc'
      },
      remote: {
        prop: 'modifyTime',
        direction: 'desc'
      }
    }) as SortSetting,
    layout,
    layoutSplits: loadLayoutSplits(),
    prevLayout: layout,
    rightPanelPinned: ls.getItem(rightPanelPinnedKey) === 'true',
    cmdHistoryInRightPanel: ls.getItem(cmdHistoryInRightPanelKey) === 'true',
    quickCommandsInRightPanel: ls.getItem(quickCommandsInRightPanelKey) === 'true',
    _rightPanelWidth: parseInt(ls.getItem(rightSidebarWidthKey), 10) || 500,
    pinnedQuickCommandBar: ls.getItem(pinnedQuickCommandBarKey) === 'y',
    openedSideBar: ls.getItem(openedSidebarKey) || '',
    _leftSidePanelWidth: parseInt(ls.getItem(leftSidePanelWidthKey), 10) || 300,
    // whether the far-left icon bar is open (hide/show works on every platform)
    _leftSideBarOpen: leftSideBarOpen,
    addPanelWidth: parseInt(ls.getItem(addPanelWidthLsKey), 10) || 300,
    pinned: ls.getItem(sidebarPinnedKey) === 'true'
  }
}

export default function initState () {
  return {
    ...initWindowState(),
    // common
    wsInited: false,
    configLoaded: false,
    startupFailed: false,
    initLoadingData: false,
    loadTime: 0,
    lastDataUpdateTime: 0,
    tabs: [] as StoreTab[],
    // Runtime only. A tab may move between panes or have no mounted tab header.
    tabActivity: new Map<string, TabActivity>(),
    unseenTabIds: new Set<string>(),
    ringingTabIds: new Set<string>(),
    activeTabId: '',
    history: [] as HistoryEntry[],
    sshConfigs: [] as UncheckedEndpoint[],
    bookmarks: [] as Bookmark[],
    bookmarksMap: new Map<BookmarkId, Bookmark>(),
    sidebarPanelTab: 'bookmarks',
    profiles: [] as Profile[],
    // The serialized placeholder is replaced with records on profile load.
    bookmarkGroups: getDefaultBookmarkGroups([]),
    _config: {} as Partial<StoreConfig>,
    terminalThemes: [] as StoredTheme[],
    themePreview: null as StoredTheme | null,
    itermThemes: exclude<ItermTheme[]>([]),
    currentBookmarkGroupId: defaultBookmarkGroupId as BookmarkId,
    bookmarkSelectMode: false,
    addressBookmarks: [] as AddressBookmark[],
    addressBookmarksLocal: window.et.isWebApp ? ls.getItemJSON(localAddrBookmarkLsKey, []) as AddressBookmark[] : [],
    openResolutionEdit: false,
    resolutions: ls.getItemJSON(resolutionsLsKey, []) as { id: string, width: number, height: number }[],
    // Loaded from DB in initData
    terminalCommandHistory: [] as { id: string, cmd: string, count: number, lastUseTime: string }[],

    // workspaces
    workspaces: [] as StoredWorkspace[],
    workspaceSaveModalVisible: false,

    // init session control
    selectedSessions: [] as unknown[],
    sessionModalVisible: false,

    // batch input selected tab ids
    _batchInputSelectedTabIds: new Set<string>(),
    aiConfigs: [] as AIConfig[],
    aiChatHistory: [] as ChatEntry[],
    agentRunning: false,
    // ask turns and the agent loop compact their conversation when the window
    // gets full; persisted here so the toggle survives a reload
    // (see components/ai/ai-compress.ts)
    aiAutoCompress: ls.getItem(aiAutoCompressLsKey) === 'true',
    // live context accounting while an agent loop is running: the agent
    // carries tool schemas and tool results that the session history does
    // not, so it publishes its own figure here (see components/ai/agent.js)
    aiContextInfo: null as AIContextInfo | null,
    showChatSessions: false,

    // sftp
    splitPaneFocus: null as { id: string, pane: string } | null,
    fileOperation: fileOperationsMap.cp as keyof typeof fileOperationsMap,
    // the clipboard text fileOperation was set for
    fileOperationText: '',
    copiedRemoteFiles: null as CopiedRemoteFiles | null,
    transferTab: 'transfer' as TransferTab,
    transferHistory: [] as TransferHistory[],
    fileTransfers: [] as FileTransfer[],
    transferToConfirm: {} as StoreRecord,
    resizeTrigger: 0,
    currentLayoutBatch: 0,
    activeTabId0: '',
    activeTabId1: '',
    activeTabId2: '',
    activeTabId3: '',
    terminalInfoProps: {} as TerminalInfoData | { pid?: undefined },
    rightPanelVisible: false,
    rightPanelTab: 'info',

    // for settings related
    settingItem: initSettingItem([], settingMap.bookmarks) as SettingItem,
    settingTab: settingMap.bookmarks as SettingName,
    bookmarkId: undefined as BookmarkId | undefined,
    showModal: 0,
    // mobile settings view: 'menu' (left col list, default) or 'content' (right col)
    settingMobileView: 'menu',

    // setting sync related
    autoSyncReady: false,
    isSyncingSetting: false,
    isSyncUpload: false,
    isSyncDownload: false,
    syncType: syncTypes.github as SyncType,
    syncServerStatus: ls.getItemJSON(syncServerDataKey, {}) as SyncStatus,

    // term search
    termSearchOpen: false,
    termSearchFocusPending: false,
    termSearch: '',
    termSearchMatchCount: 0,
    termSearchMatchIndex: 0,
    _termSearchOptions: {
      caseSensitive: false,
      wholeWord: false,
      regex: false,
      decorations: {
        activeMatchColorOverviewRuler: 'yellow'
      }
    },

    // quick commands
    quickCommands: [] as (QuickCommand & Identified)[],
    // quick commands running longer than a moment, by tab id:
    runningQuickCommands: {} as Partial<Record<string, RunningCommand>>,
    // id of the quick command waiting in the "run in terminals" picker
    qmRunInTabsId: '' as DataId,
    // the tab being recorded into a quick command: { tabId, count }
    qmRecording: null as { tabId: string, count: number } | null,
    // recorded steps waiting in the save form
    qmRecordedSteps: null as CommandStep[] | null,
    // prompt steps waiting for an answer
    qmPrompts: [] as CommandPrompt[],
    quickCommandId: '' as DataId,
    openQuickCommandBar: false,
    qmSortByFrequency: ls.getItem(qmSortByFrequencyKey) === 'yes',
    // label headings are opt-in: they make the panel taller, so off by default
    qmGroupByLabel: ls.getItem(qmGroupByLabelKey) === 'yes',
    // label headings the user folded, '' is the "No label" group
    qmCollapsedLabels: ls.getItemJSON(qmCollapsedLabelsKey, []) as string[],

    // declarative auto triggers (global; bookmark/session ones live on the tab)
    triggers: [] as Trigger[],
    triggerSessionOpen: false,

    // touch-only shortcut bar (see components/terminal/shortcut-bar-entry.tsx)
    shortcutBarVisible: false,
    // px the bar is lifted above a page-overlaying system input panel
    // (iOS / HarmonyOS) — see shortcut-bar.jsx
    shortcutBarKbOffset: 0,

    // sidebar
    menuOpened: false,

    // info/help modal
    showInfoModal: false,
    remoteHost: {
      verification: null as TrustedServer | null,
      trustRevision: 0,
      step: 'idle' as RemoteStep,
      otherWindow: false,
      error: '' as string | RemoteLimit,
      preferences: null as HostPreferences | null,
      listeningPreferences: null as Omit<HostPreferences, 'autoStart'> | null,
      passwordMode: 'temporary' as PasswordMode,
      savingPassword: false,
      invitation: null as RemoteInvitation | null
    },
    remoteSessions: [] as ActiveRemoteSession[],
    infoModalTab: infoTabs.info as keyof typeof infoTabs,
    commandLineHelp: '',

    // editor
    showEditor: false,
    // set to true to mount the text editor component,
    // so its code is only loaded when user really needs it
    textEditorRequested: false,

    // file/info modal
    showFileModal: false,

    // update
    upgradeInfo: {} as UpgradeInfo,

    // serial list related
    serials: [] as import('../types/ipc').SerialPortInfo[],
    loaddingSerials: false,

    appPath: '',
    exePath: '',
    isPortable: false,
    installSrc: '',
    // where running widgets write their logs, from the main process
    widgetLogPath: '',
    showSshConfigModal: false,
    // pending bookmark export request from the AI agent: { filter, ids,
    // requestedAt }, rendered by components/bookmark-export. Null when the
    // panel is closed.
    bookmarkExport: null as { filter: StoreRecord, ids: BookmarkId[], requestedAt: number } | null,

    // batch inputs
    batchInputs: ls.getItemJSON(batchInputLsKey, []) as string[],

    // ui
    innerWidth: window.innerWidth,
    height: 500,
    isMaximized: appWindow.isMaximized(),
    hasNodePty: window.pre.runSync('nodePtyCheck'),
    isMobile: window.innerWidth <= mobileBreakpoint,
    // reflects the input device actually in use, not screen capability — a
    // capability probe only proves the screen can be touched, not whether the
    // user operates it by touch. Seeded false and left to main.jsx, which sets
    // mouse → false / touch → true on the first real pointer event.
    isTouchDevice: false,
    fullscreen: false,
    tabsHeight: 36,

    // widgets
    widgets: [] as InstalledWidget[],
    widgetInstances: [] as WidgetInstance[],
    widgetTheme: null as ReturnType<typeof resolveTheme> | null,
    autoRunWidgets: [] as AutoRunWidget[],
    // name of the installed password manager widget, '' without one (the
    // bookmark form shows "Ignore password manager" with one)
    credentialProviderName: '',
    // move item
    openMoveModal: false,
    moveItem: null as Bookmark | StoredBookmarkGroup | null,
    moveItemIsGroup: false
  }
}

export type StoreState = ReturnType<typeof initState>
