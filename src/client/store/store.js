/**
 * central state store powered by manate - https://github.com/tylerlong/manate
 */

import initState from './init-state'
import loadDataExtend from './load-data'
import dbUpgradeExtend from './db-upgrade'
import eventExtend from './event'
import syncExtend from './sync'
import appUpgradeExtend from './app-upgrade'
import bookmarkGroupExtend from './bookmark-group'
import bookmarkExtend from './bookmark'
import commonExtend from './common'
import aiConfigsExtend from './ai-configs'
import itemExtend from './item'
import quickCommandExtend from './quick-command'
import triggerExtend from './trigger'
import sessionExtend from './session'
import settingExtend from './setting'
import sidebarExtend from './sidebar'
import sysMenuExtend from './system-menu'
import tabExtend from './tab'
import layoutExtend from './layout'
import uiThemeExtend from './ui-theme'
import terminalThemeExtend from './terminal-theme'
import transferHistoryExtend from './transfer-history'
import batchInputHistory from './batch-input-history'
import transferExtend from './transfer-list'
import addressBookmarkExtend from './address-bookmark'
import widgetsExtend from './widgets'
import mcpHandlerExtend from './mcp-handler'
import workspaceExtend from './workspace'
import isColorDark from '../common/is-color-dark'
import { getReverseColor } from '../common/reverse-color'
import { getQuickCommandTags } from '../common/quick-command-groups'
import { bookmarkCommandLabel } from '../common/quick-command-steps'
import deepCopy from 'json-deep-copy'
import getBrand from '../components/ai/get-brand'
import {
  settingMap,
  terminalFtpType,
  terminalSshConfigType,
  paneMap,
  staticNewItemTabs,
  isWin,
  sidebarWidth
} from '../common/constants'
import getInitItem from '../common/init-setting-item'
import createTitle from '../common/create-title'
import buildMap from '../common/build-map'
import {
  theme
} from 'antd'
import { refsTabs } from '../components/common/ref'

class Store {
  constructor () {
    Object.assign(
      this,
      initState()
    )
  }

  get width () {
    return window.store.innerWidth
  }

  // Apply viewport limits to both the displayed size and keyboard resizing.
  // Keep the stored widths so a wider window restores the user's preference.
  get maxLeftSidePanelWidth () {
    const { store } = window
    return Math.min(600, store.innerWidth - store.leftSideBarWidth)
  }

  get maxRightPanelWidth () {
    const { store } = window
    return Math.min(1000, store.innerWidth - store.leftSideBarWidth)
  }

  // Mobile turns a side panel into a full-screen drawer: it spans the whole
  // viewport and its width is not user-adjustable. So the stored desktop width
  // is ignored here, and so is the icon bar (the drawer covers it) — and the
  // old 500px cap, which left a strip of terminal showing on windows between
  // 500 and 600px, i.e. the top of the mobile range.
  get leftSidePanelWidth () {
    const { store } = window
    if (store.isMobile) {
      return store.innerWidth
    }
    return Math.min(store._leftSidePanelWidth, store.maxLeftSidePanelWidth)
  }

  // width of the far-left icon bar (the ~43px vertical strip with the menu
  // / bookmarks / settings icons). Distinct from leftSidePanelWidth, which is
  // the expandable bookmarks/history panel. Controlled by _leftSideBarOpen on
  // every platform: sidebarWidth when open, 0 when hidden.
  get leftSideBarWidth () {
    const { store } = window
    return store._leftSideBarOpen ? sidebarWidth : 0
  }

  // Same as leftSidePanelWidth: full-screen drawer on mobile, width not
  // user-adjustable.
  get rightPanelWidth () {
    const { store } = window
    if (store.isMobile) {
      return store.innerWidth
    }
    return Math.min(store._rightPanelWidth, store.maxRightPanelWidth)
  }

  get config () {
    return deepCopy(window.store._config)
  }

  get activeAIConfig () {
    const { aiConfigs, _config } = window.store
    // A partial sync can replace the list without syncing preferences.
    const selected = aiConfigs.find(conf => conf.id === _config.activeAIConfigId) || aiConfigs[0]
    return selected && { ...selected }
  }

  get currentQuickCommands () {
    const { currentTab } = this
    const { quickCommands } = window.store
    const currentTabQuickCommands = (
      currentTab?.quickCommands || []
    ).map((d, i) => {
      return {
        ...d,
        name: bookmarkCommandLabel(d, i, window.translate('quickCommand')),
        id: 'tab-qm-' + currentTab.id + '#' + i
      }
    })
    return [
      ...currentTabQuickCommands,
      ...quickCommands
    ]
  }

  get currentTab () {
    const {
      activeTabId
    } = this
    const tab = refsTabs.get('tab-' + activeTabId)
    if (!tab) {
      return null
    }
    return tab.props.tab
  }

  // Title bar the window really has. config.useSystemTitleBar only takes effect
  // after a restart, so the UI follows the window frame, not the setting.
  // Windows always has the system frame (see app/lib/title-bar.js), so this is
  // always true there; the setting only decides the macOS/Linux chrome.
  get isSystemTitleBar () {
    const { store } = window
    if (window.et.isWebApp) {
      return !!store.config.useSystemTitleBar
    }
    if (store._isSystemTitleBar === undefined) {
      store._isSystemTitleBar = !!window.pre.runSync('isSystemTitleBar')
    }
    return store._isSystemTitleBar
  }

  // Windows: the native caption buttons are drawn over the tab bar (window
  // controls overlay), so there is no separate title strip and the tab bar is
  // the drag area. Always on for the desktop app.
  get isWindowControlsOverlay () {
    return isWin && !window.et.isWebApp && this.isSystemTitleBar
  }

  // Whether the window has a title strip of its own to drag the window by —
  // macOS' traffic-light area, or a Linux native title bar. Windows never has
  // one: isSystemTitleBar is true there (the frame really is the system one)
  // but the caption buttons sit *over* the tab bar, so the tab bar is the drag
  // area instead. This is the derived "is there a strip" question the UI asks;
  // the name above is about the frame.
  get hasNativeTitleStrip () {
    return this.isSystemTitleBar && !this.isWindowControlsOverlay
  }

  get batchInputSelectedTabIds () {
    return Array.from(window.store._batchInputSelectedTabIds)
  }

  get rightPanelTitle () {
    const { rightPanelTab } = window.store
    if (rightPanelTab === 'ai') {
      const { baseURLAI, nameAI } = window.store.activeAIConfig || {}
      // A real provider is labelled by its address, so a stale name cannot
      // relabel someone else's endpoint. `nameAI` only fills the gap the URL
      // leaves: getBrand takes the second-to-last hostname label, which a local
      // endpoint does not have — `localhost` throws and `127.0.0.1` yields
      // "0". Neither is a brand, so a widget that points electerm at a local
      // endpoint names itself there instead of the panel reading "Custom AI
      // Model", or worse, "0".
      const brand = getBrand(baseURLAI).brand
      return (brand && /[A-Za-z]/.test(brand) ? brand : nameAI) || 'Custom AI Model'
    }
    if (rightPanelTab === 'cmdHistory') {
      return window.translate('cmdHistory')
    }
    if (rightPanelTab === 'quickCommands') {
      return window.translate('quickCommands')
    }
    return createTitle(window.store.currentTab)
  }

  get inActiveFileManager () {
    const { currentTab: tab, showModal, splitPaneFocus } = this
    if (!tab || showModal || tab.enableSftp === false) return false
    if (tab.type === terminalFtpType) return true
    const pane = tab.sshSftpSplitView && splitPaneFocus?.id === tab.id
      ? splitPaneFocus.pane
      : tab.pane
    return pane === paneMap.fileManager
  }

  get inActiveTerminal () {
    const { store } = window
    if (store.showModal) {
      return false
    }
    const { currentTab } = store
    if (!currentTab) {
      return false
    }
    const {
      type
    } = currentTab
    if (type === 'web' || type === 'rdp' || type === 'vnc' || type === 'spice') {
      return false
    }
    return currentTab.sshSftpSplitView ||
      currentTab.pane === paneMap.terminal
  }

  get defaultProfileId () {
    const { profiles } = window.store
    const defaultProfile = profiles.find(p => p.isDefault)
    return defaultProfile?.id || ''
  }

  get quickCommandTags () {
    return getQuickCommandTags(window.store.quickCommands)
  }

  get isTransporting () {
    return window.store.tabs.some(t => t.isTransporting)
  }

  get transferCount () {
    return window.store.fileTransfers.length
  }

  get settingSidebarList () {
    const {
      settingTab
    } = this
    const arr = window.store.getSidebarList(settingTab)
    const initItem = getInitItem(arr, settingTab)
    return settingTab === settingMap.history
      ? arr
      : staticNewItemTabs.has(settingTab)
        ? arr // Don't add initItem for these tabs, they will be handled separately
        : [
            deepCopy(initItem),
            ...arr
          ]
  }

  get terminalCommandSuggestions () {
    const { store } = window
    const historyCommands = store.terminalCommandHistory.map(item => item.cmd)
    const batchInputCommands = store.batchInputs || []
    const quickCommands = (store.quickCommands || []).reduce(
      (p, q) => {
        return [
          ...p,
          ...(q.commands || [])
            .filter(c => c.type !== 'key' && c.command)
            .map(c => c.command)
        ]
      },
      []
    )

    // Return raw commands
    return {
      history: historyCommands,
      batch: batchInputCommands,
      quick: quickCommands
    }
  }

  get termSearchOptions () {
    const {
      store
    } = window
    const theme = store.getThemeConfig()
    return {
      ...window.store._termSearchOptions,
      decorations: {
        activeMatchBorder: theme.yellow,
        activeMatchBackground: theme.selectionBackground,
        activeMatchColorOverviewRuler: theme.selectionBackground,
        matchBackground: theme.background,
        matchOverviewRuler: theme.yellow,
        matchBorder: getReverseColor(theme.background)
      }
    }
  }

  get tabTitles () {
    return window.store.tabs.map(d => d.title).join('#')
  }

  get onOperation () {
    const {
      store
    } = window
    return store.showModal ||
      store.showInfoModal ||
      store.showEditor ||
      store.showFileModal
  }

  get uiThemeConfig () {
    const { store } = window
    const themeConf = store.getUiThemeConfig()
    return {
      token: {
        borderRadius: 3,
        colorPrimary: themeConf.primary,
        colorBgBase: themeConf.main,
        colorError: themeConf.error,
        colorInfo: themeConf.info,
        colorSuccess: themeConf.success,
        colorWarning: themeConf.warn,
        colorTextBase: themeConf.text,
        colorLink: themeConf['text-light'],
        motion: false
      },
      algorithm: isColorDark(themeConf.main) ? theme.darkAlgorithm : theme.defaultAlgorithm
    }
  }

  get bookmarkTree () {
    const {
      bookmarks
    } = window.store
    return buildMap(bookmarks)
  }

  hasSshConfig () {
    return !!window.store
      .bookmarkGroups
      .find(b => b.id === terminalSshConfigType)
  }

  get bookmarkGroupTree () {
    const {
      bookmarkGroups
    } = window.store
    return buildMap(bookmarkGroups)
  }

  get hasOldConnectionHoppingBookmark () {
    return window.store.bookmarks.some(b => {
      return b.connectionHoppings?.length && !b.hasHopping
    })
  }
}

loadDataExtend(Store)
eventExtend(Store)
dbUpgradeExtend(Store)
syncExtend(Store)
appUpgradeExtend(Store)
bookmarkGroupExtend(Store)
bookmarkExtend(Store)
commonExtend(Store)
aiConfigsExtend(Store)
itemExtend(Store)
quickCommandExtend(Store)
triggerExtend(Store)
sessionExtend(Store)
settingExtend(Store)
sidebarExtend(Store)
sysMenuExtend(Store)
tabExtend(Store)
layoutExtend(Store)
terminalThemeExtend(Store)
uiThemeExtend(Store)
transferHistoryExtend(Store)
batchInputHistory(Store)
transferExtend(Store)
addressBookmarkExtend(Store)
widgetsExtend(Store)
mcpHandlerExtend(Store)
workspaceExtend(Store)

export const StateStore = Store
