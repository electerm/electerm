/**
 * init static state
 */
import {
  settingMap,
  defaultBookmarkGroupId,
  fileOperationsMap,
  syncTypes,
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
import { exclude } from 'manate'
import initSettingItem from '../common/init-setting-item'
import { loadLayoutSplits } from './layout'

const e = window.translate

function getDefaultBookmarkGroups (bookmarks) {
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
    ]),
    checkedKeys: ls.getItemJSON(checkedKeysLsKey, []),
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
    }),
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

export default () => {
  return {
    ...initWindowState(),
    // common
    wsInited: false,
    configLoaded: false,
    startupFailed: false,
    initLoadingData: false,
    loadTime: 0,
    lastDataUpdateTime: 0,
    tabs: [],
    // Runtime only. A tab may move between panes or have no mounted tab header.
    tabActivity: new Map(),
    unseenTabIds: new Set(),
    ringingTabIds: new Set(),
    activeTabId: '',
    history: [],
    sshConfigs: [],
    bookmarks: [],
    bookmarksMap: new Map(),
    sidebarPanelTab: 'bookmarks',
    profiles: [],
    bookmarkGroups: getDefaultBookmarkGroups([]),
    _config: {},
    terminalThemes: [],
    themePreview: null,
    itermThemes: exclude([]),
    currentBookmarkGroupId: defaultBookmarkGroupId,
    bookmarkSelectMode: false,
    addressBookmarks: [],
    addressBookmarksLocal: window.et.isWebApp ? ls.getItemJSON(localAddrBookmarkLsKey, []) : [],
    openResolutionEdit: false,
    resolutions: ls.getItemJSON(resolutionsLsKey, []),
    // terminalCommandHistory: [{ id, cmd, count, lastUseTime }]
    // Loaded from DB in initData
    terminalCommandHistory: [],

    // workspaces
    workspaces: [],
    workspaceSaveModalVisible: false,

    // init session control
    selectedSessions: [],
    sessionModalVisible: false,

    // batch input selected tab ids
    _batchInputSelectedTabIds: new Set(),
    aiConfigs: [],
    aiChatHistory: [],
    agentRunning: false,
    // ask turns and the agent loop compact their conversation when the window
    // gets full; persisted here so the toggle survives a reload
    // (see components/ai/ai-compress.js)
    aiAutoCompress: ls.getItem(aiAutoCompressLsKey) === 'true',
    // live context accounting while an agent loop is running: the agent
    // carries tool schemas and tool results that the session history does
    // not, so it publishes its own figure here (see components/ai/agent.js)
    aiContextInfo: null,
    showChatSessions: false,

    // sftp
    splitPaneFocus: null,
    fileOperation: fileOperationsMap.cp, // cp or mv
    transferTab: 'transfer',
    transferHistory: [],
    fileTransfers: [],
    transferToConfirm: {},
    resizeTrigger: 0,
    currentLayoutBatch: 0,
    activeTabId0: '',
    activeTabId1: '',
    activeTabId2: '',
    activeTabId3: '',
    terminalInfoProps: {},
    rightPanelVisible: false,
    rightPanelTab: 'info',

    // for settings related
    settingItem: initSettingItem([], settingMap.bookmarks),
    settingTab: settingMap.bookmarks, // setting tab
    bookmarkId: undefined,
    showModal: 0,
    // mobile settings view: 'menu' (left col list, default) or 'content' (right col)
    settingMobileView: 'menu',

    // setting sync related
    autoSyncReady: false,
    isSyncingSetting: false,
    isSyncUpload: false,
    isSyncDownload: false,
    syncType: syncTypes.github,
    // syncServerData: {},
    syncServerStatus: ls.getItemJSON(syncServerDataKey, {}),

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
    quickCommands: [],
    // quick commands running longer than a moment, by tab id:
    // { name, index, total, waitFor, asking, count }
    runningQuickCommands: {},
    // id of the quick command waiting in the "run in terminals" picker
    qmRunInTabsId: '',
    // the tab being recorded into a quick command: { tabId, count }
    qmRecording: null,
    // recorded steps waiting in the save form
    qmRecordedSteps: null,
    // prompt steps waiting for an answer:
    // { id, name, label, hidden, multi, shared, tabTitle }
    qmPrompts: [],
    quickCommandId: '',
    openQuickCommandBar: false,
    qmSortByFrequency: ls.getItem(qmSortByFrequencyKey) === 'yes',
    // label headings are opt-in: they make the panel taller, so off by default
    qmGroupByLabel: ls.getItem(qmGroupByLabelKey) === 'yes',
    // label headings the user folded, '' is the "No label" group
    qmCollapsedLabels: ls.getItemJSON(qmCollapsedLabelsKey, []),

    // declarative auto triggers (global; bookmark/session ones live on the tab)
    triggers: [],
    triggerSessionOpen: false,

    // touch-only shortcut bar (see components/terminal/shortcut-bar-entry.jsx)
    shortcutBarVisible: false,
    // px the bar is lifted above a page-overlaying system input panel
    // (iOS / HarmonyOS) — see shortcut-bar.jsx
    shortcutBarKbOffset: 0,

    // sidebar
    menuOpened: false,

    // info/help modal
    showInfoModal: false,
    remoteHost: {
      verification: null,
      trustRevision: 0,
      step: 'idle',
      otherWindow: false,
      error: '',
      preferences: null,
      listeningPreferences: null,
      passwordMode: 'temporary',
      savingPassword: false,
      invitation: null
    },
    remoteSessions: [],
    infoModalTab: infoTabs.info,
    commandLineHelp: '',

    // editor
    showEditor: false,
    // set to true to mount the text editor component,
    // so its code is only loaded when user really needs it
    textEditorRequested: false,

    // file/info modal
    showFileModal: false,

    // update
    upgradeInfo: {},

    // serial list related
    serials: [],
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
    bookmarkExport: null,

    // batch inputs
    batchInputs: ls.getItemJSON(batchInputLsKey, []),

    // ui
    innerWidth: window.innerWidth,
    height: 500,
    isMaximized: window.pre.runSync('isMaximized'),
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
    widgets: [],
    widgetInstances: [],
    widgetTheme: null,
    autoRunWidgets: [],
    // name of the installed password manager widget, '' without one (the
    // bookmark form shows "Ignore password manager" with one)
    credentialProviderName: '',
    // move item
    openMoveModal: false,
    moveItem: null,
    moveItemIsGroup: false
  }
}
