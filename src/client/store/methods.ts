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
import mcpHandler from './mcp-handler.js'
import workspace from './workspace.ts'

// Only typed groups contribute to the global store. Inferring the JavaScript
// groups from window.store here would make their own return types circular.
export type StoreMethods = typeof layout & typeof common & typeof event & typeof appUpgrade &
  typeof session & typeof panels & typeof sidebar & typeof systemMenu &
  typeof item & typeof profiles & typeof bookmark & typeof bookmarkGroup & typeof addressBookmark &
  ReturnType<typeof createTerminalThemeMethods> & typeof uiTheme &
  typeof tab & typeof tabLayout & typeof tabActivity & typeof workspace &
  typeof quickCommand & typeof commandHistory & typeof batchInputHistory &
  typeof transferHistory & typeof transferList & typeof trigger &
  typeof loadData & typeof dbUpgrade & ReturnType<typeof createSettingMethods> &
  ReturnType<typeof createSyncMethods> & typeof aiChat & typeof aiConfigs & typeof widgets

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
