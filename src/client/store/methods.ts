import loadData from './load-data.js'
import event from './event.ts'
import dbUpgrade from './db-upgrade.js'
import createSyncMethods from './sync.js'
import appUpgrade from './app-upgrade.ts'
import bookmarkGroup from './bookmark-group.ts'
import bookmark from './bookmark.ts'
import common from './common.ts'
import panels from './panels.ts'
import profiles from './profiles.ts'
import aiChat from './ai-chat.js'
import commandHistory from './command-history.js'
import aiConfigs from './ai-configs.js'
import item from './item.ts'
import quickCommand from './quick-command.js'
import trigger from './trigger.js'
import session from './session.ts'
import createSettingMethods from './setting.js'
import sidebar from './sidebar.ts'
import systemMenu from './system-menu.ts'
import tab from './tab.ts'
import tabLayout from './tab-layout.ts'
import tabActivity from './tab-activity.ts'
import layout from './layout.ts'
import createTerminalThemeMethods from './terminal-theme.ts'
import uiTheme from './ui-theme.ts'
import transferHistory from './transfer-history.js'
import batchInputHistory from './batch-input-history.js'
import transferList from './transfer-list.js'
import addressBookmark from './address-bookmark.ts'
import widgets from './widgets.js'
import mcpHandler from './mcp-handler.js'
import workspace from './workspace.ts'

// Only typed groups contribute to the global store. Inferring the JavaScript
// groups from window.store here would make their own return types circular.
export type StoreMethods = typeof layout & typeof common & typeof event & typeof appUpgrade &
  typeof session & typeof panels & typeof sidebar & typeof systemMenu &
  typeof item & typeof profiles & typeof bookmark & typeof bookmarkGroup & typeof addressBookmark &
  ReturnType<typeof createTerminalThemeMethods> & typeof uiTheme &
  typeof tab & typeof tabLayout & typeof tabActivity & typeof workspace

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
