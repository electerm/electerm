import loadData from './load-data.ts'
import event from './event.ts'
import dbUpgrade from './db-upgrade.ts'
import createSyncMethods from './sync.ts'
import appUpgrade from './app-upgrade.ts'
import bookmarkGroup from './bookmark-group.ts'
import bookmark from './bookmark.ts'
import common from './common.ts'
import panels from './panels.ts'
import profiles from './profiles.ts'
import aiChat from './ai-chat.ts'
import commandHistory from './command-history.ts'
import aiConfigs from './ai-configs.ts'
import item from './item.ts'
import quickCommand from './quick-command.ts'
import trigger from './trigger.ts'
import session from './session.ts'
import createSettingMethods from './setting.ts'
import sidebar from './sidebar.ts'
import systemMenu from './system-menu.ts'
import tab from './tab.ts'
import tabLayout from './tab-layout.ts'
import tabActivity from './tab-activity.ts'
import layout from './layout.ts'
import createTerminalThemeMethods from './terminal-theme.ts'
import uiTheme from './ui-theme.ts'
import transferHistory from './transfer-history.ts'
import batchInputHistory from './batch-input-history.ts'
import transferList from './transfer-list.ts'
import addressBookmark from './address-bookmark.ts'
import widgets from './widgets.ts'
import mcpHandler from './mcp-handler.ts'
import workspace from './workspace.ts'

// Compose once per renderer. Factories keep pending work private to a
// feature, while ordinary method groups need no setup or store reference.
const methods = {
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

export type StoreMethods = typeof methods
export default methods
