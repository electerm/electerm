import deepCopy from 'json-deep-copy'
import { sanitizeBookmark } from '../common/mcp-bookmark.ts'
import { savedSshAuthFields } from '../common/ssh-auth-fields.ts'
import uid from '../common/uid.ts'
import { settingMap } from '../common/constants/settings.ts'
import {
  fixBookmarkData,
  validateBookmarkData
} from '../models/bookmark.ts'
import generateTabId from '../common/id-with-stamp.ts'
import { tabFromConnection } from '../models/tab.ts'
import dangerousSessionFields from '../common/dangerous-session-fields.ts'
import {
  describeBookmarkExportFilter,
  filterBookmarksForExport
} from '../common/bookmark-export-filter.ts'

// Dangerous props that must not be accepted from MCP/AI tool calls.
// Shared with src/client/store/tab.js and the quick connect parser so the
// copies cannot drift apart. These allow arbitrary command execution if set
// (execLinux/execLinuxArgs override the shell binary, setEnv injects
// environment variables, runScripts executes scripts, interactiveValues
// injects interactive prompts, triggers auto-answer terminal output,
// proxyCommand is spawned before any SSH authentication).
const dangerousTabProps = dangerousSessionFields

// Tab/session UI state keys that must never be set by MCP/AI callers.
// A crafted `batch` (missing, string, or out-of-range) used to crash the
// Sessions render (`sizes[batch]` undefined -> cannot destructure height).
// `addTab` now clamps batch too, but strip here as first line of defense.
// `keepaliveEnabled` is runtime session state owned by the dedicated
// set_electerm_terminal_keepalive tool — a tab opened through open_tab
// must not be able to arrive already "keepalive on" while its terminal is
// not sending anything.
// `oscTitle`/`autoTitle` are internal title state: a caller-supplied autoTitle
// would show an OSC title on a tab that useTerminalControlledTitle should gate.
const tabInternalProps = [
  'batch',
  'id',
  'status',
  'pane',
  'tabCount',
  'from',
  'srcId',
  'sftpCreated',
  'isTransporting',
  'mcpStatus',
  'keepaliveEnabled',
  'activeTabId',
  'sshSftpSplitView',
  'sshTunnelResults',
  'displayRaw',
  'autoReConnect',
  '_reloadState',
  'isPinned',
  'oscTitle',
  'autoTitle'
]

function stripTabInternalProps (obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) => !tabInternalProps.includes(key))
  )
}

// Strip dangerous props from an object, returning a safe copy.
function stripDangerousTabProps (obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) => !dangerousTabProps.includes(key))
  )
}

export default {
  mcpListBookmarks () {
    return window.store.bookmarks.map(sanitizeBookmark)
  },

  mcpGetBookmark (args) {
    const { store } = window
    const bookmark = store.bookmarks.find(b => b.id === args.id)
    if (!bookmark) {
      throw new Error(`Bookmark not found: ${args.id}`)
    }
    return sanitizeBookmark(bookmark)
  },

  async mcpAddBookmark (args) {
    const { store } = window
    const safeArgs = stripTabInternalProps(stripDangerousTabProps({ ...(args || {}) }))
    const bookmark = fixBookmarkData({
      ...safeArgs,
      id: uid()
    })

    const { valid, errors } = validateBookmarkData(bookmark)
    if (!valid) {
      throw new Error(errors.join(', '))
    }

    store.addItem(bookmark.type === 'ssh' ? savedSshAuthFields(null, bookmark) : bookmark, settingMap.bookmarks)

    return {
      success: true,
      id: bookmark.id,
      message: `Bookmark "${bookmark.title}" created`
    }
  },

  mcpEditBookmark (args) {
    const { store } = window
    const { id, updates } = args || {}

    const bookmark = store.bookmarks.find(b => b.id === id)
    if (!bookmark) {
      throw new Error(`Bookmark not found: ${id}`)
    }

    const safeUpdates = stripTabInternalProps(stripDangerousTabProps({ ...(updates || {}) }))
    delete safeUpdates.id
    const updated = (safeUpdates.type || bookmark.type || 'ssh') === 'ssh'
      ? savedSshAuthFields(bookmark, safeUpdates, { editIdentityFiles: true })
      : safeUpdates
    store.editItem(id, updated, settingMap.bookmarks)

    return {
      success: true,
      message: `Bookmark "${bookmark.title}" updated`
    }
  },

  mcpDeleteBookmark (args) {
    const { store } = window
    store.delItem({ id: args.id }, settingMap.bookmarks)

    return {
      success: true,
      message: `Bookmark "${args.id}" deleted`
    }
  },

  mcpOpenBookmark (args) {
    const { store } = window
    const bookmark = store.bookmarks.find(b => b.id === args.id)
    if (!bookmark) {
      throw new Error(`Bookmark not found: ${args.id}`)
    }

    store.onSelectBookmark(args.id)

    return {
      success: true,
      message: `Opened bookmark "${bookmark.title}"`
    }
  },

  // Open the export panel for a filtered set of bookmarks.
  //
  // The caller (the AI agent) only supplies a filter. Matching runs here,
  // against the live store, and the panel is what the user acts on -- so the
  // reply can carry counts and nothing else. That is the point: a bookmark
  // export is exactly the request that would otherwise tempt a model into
  // reading every credential, and this path never hands one over.
  mcpExportBookmarks (args) {
    const { store } = window
    const { ids, byType, total, filter } = filterBookmarksForExport(
      store.bookmarks,
      store.bookmarkGroups,
      args || {}
    )
    const described = describeBookmarkExportFilter(filter)

    if (!total) {
      return {
        matched: 0,
        filter: described,
        panelOpened: false,
        message: 'No bookmark matches that filter, so no export panel was opened.'
      }
    }

    store.bookmarkExport = {
      filter,
      ids,
      requestedAt: Date.now()
    }

    return {
      matched: total,
      byType,
      filter: described,
      panelOpened: true,
      message: 'The export panel is open with the matches. The user reviews and confirms the export there. Bookmark field values are not available to you.'
    }
  },

  // ==================== Bookmark Group APIs ====================

  mcpListBookmarkGroups () {
    return deepCopy(window.store.bookmarkGroups)
  },

  async mcpAddBookmarkGroup (args) {
    const { store } = window
    const title = (args || {}).title
    if (!title || typeof title !== 'string') {
      throw new Error('title is required')
    }
    const parentId = (args || {}).parentId
    if (parentId) {
      const parent = (store.bookmarkGroups || []).find(g => g.id === parentId)
      if (!parent) {
        throw new Error(`Parent bookmark group not found: ${parentId}`)
      }
    }
    const group = {
      id: uid(),
      title,
      bookmarkIds: [],
      bookmarkGroupIds: [],
      level: parentId ? 2 : 1
    }

    await store.addBookmarkGroup(group)

    return {
      success: true,
      id: group.id,
      message: `Bookmark group "${group.title}" created`
    }
  },

  // ==================== Tab APIs ====================

  mcpListTabs () {
    const { store } = window
    return store.tabs.map(t => {
      return {
        id: t.id,
        title: t.title,
        host: t.host,
        type: t.type || 'local',
        status: t.status,
        from: t.from,
        mcpStatus: t.mcpStatus || '',
        keepalive: !!t.keepaliveEnabled,
        isTransporting: t.isTransporting,
        onData: store.tabActivity.get(t.id)?.type || '',
        batch: t.batch
      }
    })
  },

  mcpGetActiveTab () {
    const { store } = window
    const tab = store.currentTab
    if (!tab) {
      return { activeTabId: null, tab: null }
    }
    return {
      activeTabId: store.activeTabId,
      tab: {
        id: tab.id,
        title: tab.title,
        host: tab.host,
        type: tab.type || 'local',
        status: tab.status
      }
    }
  },

  mcpSwitchTab (args) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === args.tabId)
    if (!tab) {
      throw new Error(`Tab not found: ${args.tabId}`)
    }

    store.activeTabId = args.tabId
    if (tab.batch !== undefined) {
      store[`activeTabId${tab.batch}`] = args.tabId
    }

    return {
      success: true,
      message: `Switched to tab "${tab.title}"`
    }
  },

  mcpCloseTab (args) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === args.tabId)
    if (!tab) {
      throw new Error(`Tab not found: ${args.tabId}`)
    }

    store.delTab(args.tabId)

    return {
      success: true,
      message: `Closed tab "${tab.title}"`
    }
  },

  mcpReloadTab (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab) {
      throw new Error(`Tab not found: ${tabId}`)
    }

    store.reloadTab(tabId)

    return {
      success: true,
      message: `Reloaded tab "${tab.title}"`
    }
  },

  mcpDuplicateTab (args) {
    const { store } = window
    const tab = store.tabs.find(t => t.id === args.tabId)
    if (!tab) {
      throw new Error(`Tab not found: ${args.tabId}`)
    }

    store.duplicateTab(args.tabId)

    return {
      success: true,
      message: `Duplicated tab "${tab.title}"`
    }
  },

  mcpOpenLocalTerminal () {
    const { store } = window
    store.addTab()
    const newTabId = store.activeTabId
    const tab = store.tabs.find(t => t.id === newTabId)
    if (tab) {
      tab.from = 'mcp'
    }

    return {
      success: true,
      tabId: newTabId,
      message: 'Opened new local terminal'
    }
  },

  mcpOpenTab (args) {
    const { store } = window
    // Strip dangerous execution-related props before any processing.
    // This prevents MCP/AI callers from injecting execLinux/execLinuxArgs,
    // setEnv, runScripts, etc. to spawn arbitrary local processes.
    // Also strip tab UI-state props (notably `batch`): a crafted batch
    // used to crash Sessions via `sizes[batch]` undefined destructuring.
    // Batch is always assigned by addTab from the current layout.
    const safeArgs = stripTabInternalProps(stripDangerousTabProps({ ...(args || {}) }))
    const data = fixBookmarkData(safeArgs)

    const { valid, errors } = validateBookmarkData(data)
    if (!valid) {
      throw new Error(errors.join(', '))
    }

    const tab = tabFromConnection(data, generateTabId())
    tab.from = 'mcp'

    store.addTab(tab)
    const newTabId = store.activeTabId

    return {
      success: true,
      tabId: newTabId,
      type: data.type,
      message: `Opened ${data.type || 'local'} tab`
    }
  }
}
