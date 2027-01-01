import loadData from './load-data.js'
import event from './event.js'
import dbUpgrade from './db-upgrade.js'
import createSyncMethods from './sync.js'
import appUpgrade from './app-upgrade.js'
import bookmarkGroup from './bookmark-group.js'
import bookmark from './bookmark.js'
import common from './common.js'
import panels from './panels.js'
import profiles from './profiles.js'
import aiChat from './ai-chat.js'
import commandHistory from './command-history.js'
import aiConfigs from './ai-configs.js'
import item from './item.js'
import quickCommand from './quick-command.js'
import trigger from './trigger.js'
import session from './session.js'
import createSettingMethods from './setting.js'
import sidebar from './sidebar.js'
import systemMenu from './system-menu.js'
import tab from './tab.js'
import tabLayout from './tab-layout.js'
import tabActivity from './tab-activity.js'
import layout from './layout.ts'
import createTerminalThemeMethods from './terminal-theme.js'
import uiTheme from './ui-theme.js'
import transferHistory from './transfer-history.js'
import batchInputHistory from './batch-input-history.js'
import transferList from './transfer-list.js'
import addressBookmark from './address-bookmark.js'
import widgets from './widgets.js'
import mcpHandler from './mcp-handler.js'
import workspace from './workspace.js'

// Only typed groups contribute to the global store. Inferring the JavaScript
// groups from window.store here would make their own return types circular.
export type StoreMethods = typeof layout

// Compose once per renderer. Factories keep pending work private to a
// feature, while ordinary method groups need no setup or store reference.
export default {
  ...loadData,
  ...event,
  ...dbUpgrade,
  ...createSyncMethods(),
  ...appUpgrade,
  ...bookmarkGroup,
  ...bookmark,
  ...common,
  ...panels,
  ...profiles,
  ...aiChat,
  ...commandHistory,
  ...aiConfigs,
  ...item,
  ...quickCommand,
  ...trigger,
  ...session,
  ...createSettingMethods(),
  ...sidebar,
  ...systemMenu,
  ...tab,
  ...tabLayout,
  ...tabActivity,
  ...layout,
  ...createTerminalThemeMethods(),
  ...uiTheme,
  ...transferHistory,
  ...batchInputHistory,
  ...transferList,
  ...addressBookmark,
  ...widgets,
  ...mcpHandler,
  ...workspace
}
