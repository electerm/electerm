/**
 * MCP (Model Context Protocol) handler for store
 * Handles IPC requests from the MCP server widget
 */

import { sanitizeBookmark } from '../common/mcp-bookmark.js'
import { savedSshAuthFields } from '../common/ssh-auth-fields.js'
import uid from '../common/uid'
import { settingMap } from '../common/constants'
import { refs } from '../components/common/ref'
import { runCmd, execCmd } from '../components/terminal/terminal-apis'
import { getIdleShellType } from '../components/terminal/idle-shell'
import {
  createPtyExecLine,
  createPtyExitMatcher
} from '../components/terminal/pty-exec-wrapper'
import { isWin, isMac } from '../common/platform'
import { getTerminalContext } from '../components/terminal/terminal-context'
import deepCopy from 'json-deep-copy'
import {
  getLocalFileInfo,
  getRemoteFileInfo
} from '../components/sftp/file-read'
import {
  fixBookmarkData,
  validateBookmarkData
} from '../components/bookmark-form/fix-bookmark-default'
import newTerm from '../common/new-terminal'
import dangerousSessionFields from '../common/dangerous-session-fields'
import {
  describeBookmarkExportFilter,
  filterBookmarksForExport
} from '../common/bookmark-export-filter'
import {
  decideTransferApproval,
  normalizeConflictPolicy
} from '../common/mcp-transfer-guard.js'
import confirmMcpTransfer from '../components/common/mcp-transfer-approval.jsx'
import { prepareZmodem, startZmodem } from './mcp-zmodem.js'
import { isTerminalMoving } from './quick-command'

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

// ==================== Tab MCP status tag helpers ====================
// Reflect MCP activity on the tab title via tab.mcpStatus
// (rendered as [running]/[waiting]/[done]/[error] by create-title.jsx).

const mcpStatusTimers = new Map()

function findMcpTab (tabId) {
  return window.store.tabs.find(t => t.id === tabId)
}

function setTabMcpStatus (tabId, status) {
  const tab = findMcpTab(tabId)
  if (!tab) {
    return
  }
  const timer = mcpStatusTimers.get(tabId)
  if (timer) {
    clearTimeout(timer)
    mcpStatusTimers.delete(tabId)
  }
  tab.mcpStatus = status
}

// Set a status that auto-clears after clearDelay ms (clearDelay 0 = keep
// until the next status change). The clear only applies if the status
// has not been replaced in the meantime.
function setTabMcpStatusAuto (tabId, status, clearDelay = 6000) {
  setTabMcpStatus(tabId, status)
  if (!clearDelay) {
    return
  }
  mcpStatusTimers.set(tabId, setTimeout(() => {
    mcpStatusTimers.delete(tabId)
    const tab = findMcpTab(tabId)
    if (tab && tab.mcpStatus === status) {
      tab.mcpStatus = ''
    }
  }, clearDelay))
}

export default Store => {
  // Initialize MCP handler - called when MCP widget is started
  Store.prototype.initMcpHandler = function () {
    if (window._mcpHandlerInitialized) {
      return
    }
    window._mcpHandlerInitialized = true
    const { ipcOnEvent } = window.pre
    // Listen for MCP requests from main process
    ipcOnEvent('mcp-request', (event, request) => {
      try {
        const { requestId, action, data } = request || {}
        if (action === 'tool-call') {
          window.store.handleMcpToolCall(
            requestId,
            data && data.toolName,
            data && data.args,
            data && data.transferPolicy
          )
        }
      } catch (err) {
        // Never let a malformed IPC payload break the UI thread
        console.error('mcp-request dispatch error', err)
      }
    })
  }

  // Handle individual tool calls
  Store.prototype.handleMcpToolCall = async function (requestId, toolName, args, transferPolicy) {
    const { store } = window
    args = args || {}

    try {
      let result

      // The task registry follows the terminal on claim. Tell the widget
      // to defer a poll while either renderer is handing over the shell.
      if (args.taskId && args.tabId) {
        const term = refs.get('term-' + args.tabId)
        // A successful claim can also overtake a request to the old owner.
        if (!term || isTerminalMoving(args.tabId, term) || term.state?.loading) {
          return window.api.sendMcpResponse({ requestId, result: { tabMoving: true } })
        }
      }

      switch (toolName) {
        // Bookmark operations
        case 'list_bookmarks':
          result = store.mcpListBookmarks(args)
          break
        case 'get_bookmark':
          result = store.mcpGetBookmark(args)
          break
        case 'add_bookmark':
          result = await store.mcpAddBookmark(args)
          break
        case 'edit_bookmark':
          result = store.mcpEditBookmark(args)
          break
        case 'delete_bookmark':
          result = store.mcpDeleteBookmark(args)
          break
        case 'open_bookmark':
          result = store.mcpOpenBookmark(args)
          break

        // Bookmark group operations
        case 'list_bookmark_groups':
          result = store.mcpListBookmarkGroups()
          break
        case 'add_bookmark_group':
          result = await store.mcpAddBookmarkGroup(args)
          break
        /*
        case 'list_quick_commands':
          result = store.mcpListQuickCommands()
          break
        case 'add_quick_command':
          result = store.mcpAddQuickCommand(args)
          break
        case 'run_quick_command':
          result = store.mcpRunQuickCommand(args)
          break
        case 'delete_quick_command':
          result = store.mcpDeleteQuickCommand(args)
          break
          */
        // Tab operations
        case 'list_tabs':
          result = store.mcpListTabs()
          break
        case 'get_active_tab':
          result = store.mcpGetActiveTab()
          break
        case 'switch_tab':
          result = store.mcpSwitchTab(args)
          break
        case 'close_tab':
          result = store.mcpCloseTab(args)
          break
        case 'reload_tab':
          result = store.mcpReloadTab(args)
          break
        case 'duplicate_tab':
          result = store.mcpDuplicateTab(args)
          break
        case 'open_local_terminal':
          result = store.mcpOpenLocalTerminal()
          break
        case 'open_tab':
          result = store.mcpOpenTab(args)
          break

        // Terminal operations
        case 'send_terminal_command':
          result = store.mcpSendTerminalCommand(args)
          break
        case 'get_terminal_selection':
          result = store.mcpGetTerminalSelection(args)
          break
        case 'get_terminal_output':
          result = store.mcpGetTerminalOutput(args)
          break
        case 'wait_for_terminal_idle':
          result = await store.mcpWaitForTerminalIdle(args)
          break
        case 'get_terminal_status':
          result = store.mcpGetTerminalStatus(args)
          break
        case 'cancel_terminal_command':
          result = store.mcpCancelTerminalCommand(args)
          break
        case 'set_terminal_keepalive':
          result = store.mcpSetTerminalKeepalive(args)
          break
        case 'execute_command':
          result = await store.mcpExecuteCommand(args)
          break

        // Background task operations
        case 'run_background_command':
          result = store.mcpRunBackgroundCommand(args)
          break
        case 'get_background_task_status':
          result = await store.mcpGetBackgroundTaskStatus(args)
          break
        case 'get_background_task_log':
          result = await store.mcpGetBackgroundTaskLog(args)
          break
        case 'cancel_background_task':
          result = await store.mcpCancelBackgroundTask(args)
          break
        case 'cleanup_background_task':
          result = await store.mcpCleanupBackgroundTask(args)
          break

        // SFTP operations
        case 'sftp_list':
          result = await store.mcpSftpList(args)
          break
        case 'sftp_del':
          result = await store.mcpSftpDel(args)
          break
        case 'sftp_stat':
          result = await store.mcpSftpStat(args)
          break
        case 'sftp_read_file':
          result = await store.mcpSftpReadFile(args)
          break

        // File transfer operations
        case 'sftp_upload':
          result = await store.mcpSftpUpload(args, transferPolicy)
          break
        case 'sftp_download':
          result = await store.mcpSftpDownload(args, transferPolicy)
          break

        // Transfer list/history operations
        case 'sftp_transfer_list':
          result = store.mcpSftpTransferList()
          break
        case 'sftp_transfer_history':
          result = store.mcpSftpTransferHistory()
          break

        // Zmodem (trzsz/rzsz) operations
        case 'prepare_zmodem':
          result = await prepareZmodem(args)
          break
        case 'zmodem_upload':
        case 'zmodem_download':
          result = await startZmodem(toolName === 'zmodem_upload' ? 'upload' : 'download', args, transferPolicy)
          break

        // Settings operations
        case 'get_settings':
          result = store.mcpGetSettings()
          break

        default:
          throw new Error(`Unknown tool: ${toolName}`)
      }

      window.api.sendMcpResponse({
        requestId,
        result
      })
    } catch (error) {
      window.api.sendMcpResponse({
        requestId,
        error: error.message
      })
    }
  }

  // ==================== Bookmark APIs ====================

  Store.prototype.mcpListBookmarks = function () {
    return window.store.bookmarks.map(sanitizeBookmark)
  }

  Store.prototype.mcpGetBookmark = function (args) {
    const { store } = window
    const bookmark = store.bookmarks.find(b => b.id === args.id)
    if (!bookmark) {
      throw new Error(`Bookmark not found: ${args.id}`)
    }
    return sanitizeBookmark(bookmark)
  }

  Store.prototype.mcpAddBookmark = async function (args) {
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
  }

  Store.prototype.mcpEditBookmark = function (args) {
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
  }

  Store.prototype.mcpDeleteBookmark = function (args) {
    const { store } = window
    store.delItem({ id: args.id }, settingMap.bookmarks)

    return {
      success: true,
      message: `Bookmark "${args.id}" deleted`
    }
  }

  Store.prototype.mcpOpenBookmark = function (args) {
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
  }

  // Open the export panel for a filtered set of bookmarks.
  //
  // The caller (the AI agent) only supplies a filter. Matching runs here,
  // against the live store, and the panel is what the user acts on -- so the
  // reply can carry counts and nothing else. That is the point: a bookmark
  // export is exactly the request that would otherwise tempt a model into
  // reading every credential, and this path never hands one over.
  Store.prototype.mcpExportBookmarks = function (args) {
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
  }

  // ==================== Bookmark Group APIs ====================

  Store.prototype.mcpListBookmarkGroups = function () {
    return deepCopy(window.store.bookmarkGroups)
  }

  Store.prototype.mcpAddBookmarkGroup = async function (args) {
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
  }

  // ==================== Quick Command APIs ====================

  // Store.prototype.mcpListQuickCommands = function () {
  //   return deepCopy(window.store.quickCommands)
  // }

  // Store.prototype.mcpAddQuickCommand = function (args) {
  //   const { store } = window
  //   const qm = {
  //     id: uid(),
  //     name: args.name,
  //     commands: args.commands,
  //     inputOnly: args.inputOnly || false,
  //     labels: args.labels || []
  //   }

  //   store.addQuickCommand(qm)

  //   return {
  //     success: true,
  //     id: qm.id,
  //     message: `Quick command "${qm.name}" created`
  //   }
  // }

  // Store.prototype.mcpRunQuickCommand = function (args) {
  //   const { store } = window
  //   const qm = store.quickCommands.find(q => q.id === args.id)
  //   if (!qm) {
  //     throw new Error(`Quick command not found: ${args.id}`)
  //   }

  //   store.runQuickCommandItem(args.id)

  //   return {
  //     success: true,
  //     message: `Executed quick command "${qm.name}"`
  //   }
  // }

  // Store.prototype.mcpDeleteQuickCommand = function (args) {
  //   const { store } = window
  //   const qm = store.quickCommands.find(q => q.id === args.id)
  //   if (!qm) {
  //     throw new Error(`Quick command not found: ${args.id}`)
  //   }

  //   store.delQuickCommand({ id: args.id })

  //   return {
  //     success: true,
  //     message: `Deleted quick command "${qm.name}"`
  //   }
  // }

  // ==================== Tab APIs ====================

  Store.prototype.mcpListTabs = function () {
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
  }

  Store.prototype.mcpGetActiveTab = function () {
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
  }

  Store.prototype.mcpSwitchTab = function (args) {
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
  }

  Store.prototype.mcpCloseTab = function (args) {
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
  }

  Store.prototype.mcpReloadTab = function (args) {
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
  }

  Store.prototype.mcpDuplicateTab = function (args) {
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
  }

  Store.prototype.mcpOpenLocalTerminal = function () {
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
  }

  Store.prototype.mcpOpenTab = function (args) {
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

    const tab = {
      ...data,
      from: 'mcp',
      ...newTerm(true, true)
    }
    delete tab.batch

    store.addTab(tab)
    const newTabId = store.activeTabId

    return {
      success: true,
      tabId: newTabId,
      type: data.type,
      message: `Opened ${data.type || 'local'} tab`
    }
  }

  // ==================== Terminal APIs ====================

  // A departing tab can still have a renderer ref. Reject before reporting
  // success, tracking a background task or polling for a PTY sentinel.
  function currentTerminal (tabId) {
    if (!tabId) throw new Error('No active terminal')
    const tab = findMcpTab(tabId)
    if (!tab) throw new Error(`Tab not found: ${tabId}`)
    const term = refs.get('term-' + tabId)
    if (isTerminalMoving(tabId, term)) {
      throw new Error('The terminal tab is moving. Retry in its current window.')
    }
    return { tab, term }
  }

  function requireWritable (term) {
    const addon = term?.attachAddon
    if (!term?.term || !addon || addon.disposed || addon.socket?.readyState !== 1 || addon.socket.attached === false) {
      throw new Error('Terminal not connected')
    }
  }

  // These operations need the originating window's refs.
  // Track each call separately: execute can nest PTY polling on the same tab.
  const activeOperations = new Set()
  const backgroundTasks = new Map()

  Store.prototype.hasMcpTerminalActivity = function (tabId) {
    for (const { tab } of activeOperations) {
      if (tab.id === tabId) return true
    }
    return false
  }

  function withTerminalActivity (run) {
    return async args => {
      const target = currentTerminal(args.tabId || window.store.activeTabId)
      activeOperations.add(target)
      try {
        return await run(args, target)
      } finally {
        activeOperations.delete(target)
      }
    }
  }

  Store.prototype.mcpSendTerminalCommand = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    const command = args.command

    if (!tabId) {
      throw new Error('No active terminal')
    }

    if (command === undefined || command === null) {
      throw new Error('No command provided')
    }

    const { term } = currentTerminal(tabId)
    requireWritable(term)
    term.runQuickCommand(command, args.inputOnly || false)
    // Show [running] on the tab; auto-clears if the caller never waits.
    setTabMcpStatusAuto(tabId, 'running', 15000)

    return {
      success: true,
      message: 'Command sent to terminal'
    }
  }

  Store.prototype.mcpGetTerminalSelection = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId

    if (!tabId) {
      throw new Error('No active terminal')
    }

    const term = refs.get('term-' + tabId)
    if (!term || !term.term) {
      throw new Error('Terminal not found')
    }

    const selection = term.term.getSelection()

    return {
      selection: selection || '',
      tabId
    }
  }

  Store.prototype.mcpGetTerminalOutput = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    const lineCount = args.lines || 50

    if (!tabId) {
      throw new Error('No active terminal')
    }

    const term = refs.get('term-' + tabId)
    if (!term || !term.term) {
      throw new Error('Terminal not found')
    }

    const buffer = term.term.buffer.active
    if (!buffer) {
      throw new Error('Terminal buffer not available')
    }

    const cursorY = buffer.cursorY || 0
    const baseY = buffer.baseY || 0
    const totalLines = buffer.length || 0

    // Calculate the actual content range
    // baseY is the scroll offset, cursorY is cursor position in viewport
    const actualContentEnd = baseY + cursorY + 1
    const startLine = Math.max(0, actualContentEnd - lineCount)
    const endLine = Math.min(totalLines, actualContentEnd)
    const lines = []

    for (let i = startLine; i < endLine; i++) {
      const line = buffer.getLine(i)
      if (line) {
        const text = line.translateToString(true)
        lines.push(text)
      }
    }

    return {
      output: lines.join('\n'),
      lineCount: lines.length,
      cursorY,
      baseY,
      tabId
    }
  }

  Store.prototype.mcpWaitForTerminalIdle = withTerminalActivity(async (args, { tab }) => {
    const { store } = window
    const tabId = tab.id
    const timeout = Math.min(args.timeout || 30000, 120000)
    const pollInterval = 500
    const minWait = args.minWait !== undefined ? args.minWait : 1000
    const lineCountToFetch = args.lines || 50

    setTabMcpStatus(tabId, 'waiting')
    const start = Date.now()

    // Brief initial wait so the command has time to start producing output
    if (minWait > 0) {
      await new Promise(resolve => setTimeout(resolve, minWait))
    }

    const collectOutput = () => {
      const term = refs.get('term-' + tabId)
      if (!term || !term.term) return { output: '', lineCount: 0 }
      const buffer = term.term.buffer.active
      if (!buffer) return { output: '', lineCount: 0 }
      const cursorY = buffer.cursorY || 0
      const baseY = buffer.baseY || 0
      const totalLines = buffer.length || 0
      const actualContentEnd = baseY + cursorY + 1
      const startLine = Math.max(0, actualContentEnd - lineCountToFetch)
      const endLine = Math.min(totalLines, actualContentEnd)
      const lines = []
      for (let i = startLine; i < endLine; i++) {
        const line = buffer.getLine(i)
        if (line) lines.push(line.translateToString(true))
      }
      return { output: lines.join('\n'), lineCount: lines.length }
    }

    // A persistent unread mark does not count as terminal activity.
    while (Date.now() - start < timeout) {
      if (!store.tabActivity.has(tabId)) {
        const { output, lineCount } = collectOutput()
        setTabMcpStatusAuto(tabId, 'done')
        return {
          tabId,
          elapsed: Date.now() - start,
          timedOut: false,
          output,
          lineCount
        }
      }
      await new Promise(resolve => setTimeout(resolve, pollInterval))
    }

    // Timeout reached — return whatever is currently in the buffer.
    // The command is still producing output, so keep showing [running].
    setTabMcpStatus(tabId, 'running')
    const { output, lineCount } = collectOutput()
    return {
      tabId,
      elapsed: Date.now() - start,
      timedOut: true,
      message: `Terminal still active after ${timeout}ms`,
      output,
      lineCount
    }
  })

  // ==================== Terminal Status & Cancel ====================

  function terminalContext (tab, term) {
    const platform = window.et?.isWebApp ? 'unknown' : isWin ? 'win32' : isMac ? 'darwin' : 'linux'
    return getTerminalContext(tab, term, platform)
  }

  Store.prototype.mcpGetTerminalStatus = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }

    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab) throw new Error(`Tab not found: ${tabId}`)
    const onData = store.tabActivity.get(tabId)?.type || ''
    const term = refs.get('term-' + tabId)

    let output = ''
    let lineCount = 0
    if (term && term.term) {
      const buffer = term.term.buffer.active
      if (buffer) {
        const lines = []
        const cursorY = buffer.cursorY || 0
        const baseY = buffer.baseY || 0
        const totalLines = buffer.length || 0
        const end = baseY + cursorY + 1
        const start = Math.max(0, end - 20)
        for (let i = start; i < Math.min(totalLines, end); i++) {
          const line = buffer.getLine(i)
          if (line) {
            lines.push(line.translateToString(true))
          }
        }
        output = lines.join('\n')
        lineCount = lines.length
      }
    }

    return {
      tabId,
      ...terminalContext(tab, term),
      isRunning: onData === 'feed',
      hasPasswordPrompt: onData === 'password',
      isIdle: !onData,
      // Read the live terminal when it is mounted (that is what actually
      // sends keepalives); fall back to the tab mirror for a tab whose
      // terminal has not been created yet.
      keepalive: term && typeof term.getKeepalive === 'function'
        ? term.getKeepalive()
        : !!(tab && tab.keepaliveEnabled),
      output,
      lineCount
    }
  }

  // Enable/disable the per-session keepalive — the same switch the heartbeat
  // icon in the session toolbar drives (attach-addon-custom._checkKeepalive
  // writes a newline to the PTY once the session has been idle, which resets
  // shell idle timers). This is what keeps a session alive during a long
  // SFTP transfer when nobody is typing into the terminal.
  Store.prototype.mcpSetTerminalKeepalive = function (args) {
    const { store } = window
    const tabId = (args && args.tabId) || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }
    if (typeof (args && args.enabled) !== 'boolean') {
      throw new Error('enabled (boolean) is required')
    }

    const tab = store.tabs.find(t => t.id === tabId)
    if (!tab) {
      throw new Error(`Tab not found: ${tabId}`)
    }

    const term = refs.get('term-' + tabId)
    if (!term || typeof term.setKeepalive !== 'function') {
      throw new Error(`Terminal not ready for tab "${tabId}"`)
    }

    const enabled = term.setKeepalive(args.enabled)
    // Mirror onto the tab so the toolbar heartbeat icon reflects an
    // MCP-driven change (the tab flag is what the icon renders).
    tab.keepaliveEnabled = enabled

    return {
      success: true,
      tabId,
      keepalive: enabled,
      message: enabled
        ? 'Session keepalive enabled'
        : 'Session keepalive disabled'
    }
  }

  Store.prototype.mcpCancelTerminalCommand = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }

    const { term } = currentTerminal(tabId)
    requireWritable(term)
    term.attachAddon._sendData('\x03')
    return {
      success: true,
      message: 'Sent Ctrl+C to terminal',
      tabId
    }
  }

  // ==================== Structured Command Execution ====================

  // Keep at most maxChars of a string, favoring the tail (most recent output).
  function truncateTail (str, maxChars) {
    if (!str || !maxChars || str.length <= maxChars) {
      return { text: str || '', truncated: false }
    }
    return { text: str.slice(-maxChars), truncated: true }
  }

  // Read up to maxLines lines from the active terminal buffer.
  function collectBufferLines (tabId, maxLines = 800) {
    const term = refs.get('term-' + tabId)
    if (!term || !term.term) return []
    const buffer = term.term.buffer.active
    if (!buffer) return []
    const cursorY = buffer.cursorY || 0
    const baseY = buffer.baseY || 0
    const totalLines = buffer.length || 0
    const end = Math.min(totalLines, baseY + cursorY + 1)
    const start = Math.max(0, end - maxLines)
    const lines = []
    for (let i = start; i < end; i++) {
      const line = buffer.getLine(i)
      // Trim empty cells left by a wide character wrapping early. An
      // explicit range preserves literal trailing spaces in xterm's buffer.
      const text = line ? line.translateToString(true, 0, line.length) : ''
      // A narrow pane can wrap even the completion marker across rows.
      if (line?.isWrapped && lines.length) lines[lines.length - 1] += text
      else lines.push(text)
    }
    return lines
  }

  // PTY fallback for non-SSH tabs: wrap the command with unique begin/end
  // sentinels, then poll the terminal buffer for the end sentinel carrying
  // the exit code. stderr cannot be separated in a PTY — it is merged into
  // stdout and flagged via stderrMerged.
  Store.prototype.mcpExecuteCommandPty = withTerminalActivity(async (args, { tab, term }) => {
    const { command, timeoutMs } = args
    const tabId = tab.id
    requireWritable(term)
    const marker = `__ET_EXEC_${uid()}__`
    const startLine = `${marker}S`
    const { shell, platform } = terminalContext(tab, term)
    const wrapped = createPtyExecLine({
      command,
      marker,
      shell: shell === 'unknown' ? '' : shell,
      isWindows: platform === 'win32'
    })
    term.runQuickCommand(wrapped)

    const start = Date.now()
    const pollInterval = 300
    const readExitCode = createPtyExitMatcher(marker)

    while (Date.now() - start < timeoutMs) {
      // Read the buffer first: a session that ended can still hold the finished
      // command's output and its end sentinel, and that answer must win.
      const lines = collectBufferLines(tabId)
      let endIdx = -1
      let exitCode = null
      for (let i = lines.length - 1; i >= 0; i--) {
        const code = readExitCode(lines[i])
        if (code !== null) {
          endIdx = i
          exitCode = code
          break
        }
      }
      if (endIdx >= 0) {
        let startIdx = -1
        for (let i = endIdx - 1; i >= 0; i--) {
          if (lines[i].trim() === startLine) {
            startIdx = i
            break
          }
        }
        const outLines = lines.slice(startIdx + 1, endIdx)
        return {
          stdout: outLines.join('\n').replace(/\n+$/, ''),
          stderr: '',
          stderrMerged: true,
          exitCode,
          durationMs: Date.now() - start,
          timedOut: false
        }
      }
      // A command that ends the shell (`exit`) closes the tab or stops the
      // session, so the end sentinel is never coming. Report that instead of
      // polling a dead terminal for the rest of the timeout.
      const session = refs.get('term-' + tabId)
      if (!session || session.state?.sessionStopped) {
        throw new Error(
          'The terminal session closed before the command finished — ' +
          'the tab was closed or its shell exited'
        )
      }
      await new Promise(resolve => setTimeout(resolve, pollInterval))
    }

    // Timeout: return whatever followed the start sentinel (if it appeared)
    const lines = collectBufferLines(tabId)
    let startIdx = -1
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim() === startLine) {
        startIdx = i
        break
      }
    }
    const outLines = startIdx >= 0 ? lines.slice(startIdx + 1) : []
    return {
      stdout: outLines.join('\n').replace(/\n+$/, ''),
      stderr: '',
      stderrMerged: true,
      exitCode: null,
      durationMs: Date.now() - start,
      timedOut: true
    }
  })

  Store.prototype.mcpExecuteCommand = withTerminalActivity(async (args, { tab }) => {
    const { store } = window
    const { command } = args
    const tabId = tab.id
    const timeoutMs = Math.min(Math.max(args.timeoutMs || 120000, 1000), 600000)
    const maxOutputBytes = args.maxOutputBytes || 204800
    // 'exec' (default): SSH exec channel with sentinel-PTY fallback.
    // 'pty': force sentinel capture in the visible terminal — for commands
    // that need a TTY (color output, sudo prompts, TTY-dependent tools).
    const requestedMode = args.mode === 'pty' ? 'pty' : 'exec'

    if (!command) {
      throw new Error('No command provided')
    }

    const isSsh = tab.type === 'ssh' || (!tab.type && !!tab.host)
    const start = Date.now()
    let result = null
    let mode = 'pty'

    setTabMcpStatus(tabId, 'running')
    try {
      if (requestedMode === 'exec' && isSsh) {
        try {
          const r = await execCmd(tabId, command, timeoutMs)
          result = {
            stdout: r.stdout || '',
            stderr: r.stderr || '',
            stderrMerged: false,
            exitCode: typeof r.exitCode === 'number' ? r.exitCode : null,
            durationMs: Date.now() - start,
            timedOut: !!r.timedOut
          }
          mode = 'exec'
        } catch (e) {
          // Only session types that genuinely lack an exec channel
          // (local/telnet/serial/...) fall back to PTY sentinel capture.
          // An SSH tab always has exec support, so any exec failure there
          // means the connection is dead — surface it immediately as
          // [error] instead of polling a dead terminal for the full
          // timeout and misreporting timedOut.
          if (isSsh || !/not supported/i.test(e.message || '')) {
            throw e
          }
        }
      }

      if (!result) {
        result = await store.mcpExecuteCommandPty({ command, tabId, timeoutMs })
      }
    } catch (err) {
      setTabMcpStatusAuto(tabId, 'error')
      throw err
    }
    setTabMcpStatusAuto(tabId, result.timedOut ? 'running' : 'done')

    const out = truncateTail(result.stdout, maxOutputBytes)
    const err = truncateTail(result.stderr, maxOutputBytes)

    return {
      stdout: out.text,
      stderr: err.text,
      stderrMerged: result.stderrMerged,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      truncated: out.truncated || err.truncated,
      mode,
      tabId
    }
  })

  // ==================== Background Task Management ====================

  function taskFiles (id) {
    return {
      logFile: `/tmp/electerm-${id}.log`,
      pidFile: `/tmp/electerm-${id}.pid`,
      exitFile: `/tmp/electerm-${id}.exit`
    }
  }

  // A detached job can finish without being polled. Its last known status
  // must never block a move or cause a monitor command to be typed on drag.
  Store.prototype.getMcpBackgroundTasks = function (tabId) {
    return Array.from(backgroundTasks.values()).filter(task => task.tabId === tabId)
  }

  Store.prototype.releaseMcpBackgroundTasks = function (tabId) {
    for (const task of backgroundTasks.values()) {
      if (task.tabId === tabId) backgroundTasks.delete(task.id)
    }
    setTabMcpStatus(tabId, '')
  }

  Store.prototype.restoreMcpBackgroundTasks = function (tabId, tasks = []) {
    for (const task of tasks) {
      // Monitor commands interpolate these paths. Only derive them locally.
      if (typeof task.id !== 'string' || !/^bg-\d+-[\w-]+$/.test(task.id)) continue
      backgroundTasks.set(task.id, { ...task, tabId, ...taskFiles(task.id) })
    }
  }

  const monitor = withTerminalActivity(async ({ tabId, cmd }, { term }) => {
    if (term?.isSsh()) return runCmd(tabId, cmd)
    // Local monitoring shares the user's PTY. Use the POSIX sentinel capture
    // only at an empty shell prompt so output excludes the prompt and history.
    const shell = await getIdleShellType(tabId)
    if (!['sh', 'bash', 'zsh', 'dash', 'ash'].includes(shell)) {
      throw new Error('Wait for the terminal to return to an empty POSIX shell prompt, then retry background monitoring.')
    }
    const result = await window.store.mcpExecuteCommandPty({ command: cmd, tabId, timeoutMs: 10000 })
    if (result.timedOut) throw new Error('Background monitor command timed out')
    return result.stdout
  })

  function runMonitorCmd (tabId, cmd) {
    return monitor({ tabId, cmd })
  }

  Store.prototype.mcpRunBackgroundCommand = function (args) {
    const { store } = window
    const tabId = args.tabId || store.activeTabId
    if (!tabId) {
      throw new Error('No active terminal')
    }
    if (!args.command) {
      throw new Error('No command provided')
    }

    // Jobs started at the same time in different windows can end up together.
    const taskId = `bg-${Date.now()}-${uid()}`
    const { logFile, pidFile, exitFile } = taskFiles(taskId)

    // Encode command as base64 to avoid all quote-escaping issues.
    // The subshell runs the user's command, captures its exit code, then cleans up the PID file.
    const b64 = btoa(args.command)
    const inner = `eval "$(echo ${b64} | base64 --decode)" > ${logFile} 2>&1; e=$?; echo $e > ${exitFile}; rm -f ${pidFile}`
    const wrapped = `nohup bash -c '${inner}' </dev/null >/dev/null 2>&1 & echo $! > ${pidFile}; disown`

    store.mcpSendTerminalCommand({ command: wrapped, tabId, inputOnly: false })

    const task = {
      id: taskId,
      command: args.command,
      tabId,
      startTime: Date.now(),
      logFile,
      pidFile,
      exitFile,
      status: 'started'
    }
    backgroundTasks.set(taskId, task)
    setTabMcpStatus(task.tabId, 'running')

    return {
      taskId,
      tabId,
      logFile,
      pidFile,
      exitFile,
      message: 'Command started in background. Use get_background_task_status to check.'
    }
  }

  async function readTaskPid (task) {
    const output = await runMonitorCmd(task.tabId,
      `cat ${task.pidFile} 2>/dev/null`)
    const pid = output.trim()
    if (pid && !/^[1-9]\d*$/.test(pid)) throw new Error('Invalid background task PID')
    return pid
  }

  Store.prototype.mcpGetBackgroundTaskStatus = async function (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const pid = await readTaskPid(task)

    if (!pid) {
      // PID file is gone. The wrapper removes it when the command finishes,
      // so a missing PID file usually means COMPLETED — check the exit file
      // before reporting unknown.
      const exitOutput = await runMonitorCmd(task.tabId,
        `cat ${task.exitFile} 2>/dev/null`)
      const exitCode = exitOutput.trim()
      if (exitCode !== '') {
        task.status = 'completed'
        task.exitCode = parseInt(exitCode, 10)
        task.endTime = Date.now()
        setTabMcpStatusAuto(task.tabId, 'done')
        return { ...task, status: 'completed', exitCode: task.exitCode }
      }
      return { ...task, status: 'unknown', message: 'PID file not found' }
    }

    const aliveCheck = await runMonitorCmd(task.tabId,
      `kill -0 ${pid} 2>/dev/null && echo alive || echo dead`)

    if (aliveCheck.trim() === 'alive') {
      task.status = 'running'
      setTabMcpStatus(task.tabId, 'running')
      return { ...task, pid, status: 'running' }
    }

    // Process exited — read exit code
    const exitOutput = await runMonitorCmd(task.tabId,
      `cat ${task.exitFile} 2>/dev/null`)
    const exitCode = exitOutput.trim()

    task.status = 'completed'
    task.exitCode = exitCode !== '' ? parseInt(exitCode, 10) : null
    task.endTime = Date.now()
    setTabMcpStatusAuto(task.tabId, 'done')
    return { ...task, pid, status: 'completed', exitCode: task.exitCode }
  }

  Store.prototype.mcpGetBackgroundTaskLog = async function (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const lines = args.lines ?? 100
    if (!Number.isSafeInteger(lines) || lines < 0) throw new Error('Expected a non-negative integer for lines')
    const output = await runMonitorCmd(task.tabId,
      `tail -n ${lines} ${task.logFile} 2>/dev/null || echo '(no output yet)'`)

    return {
      taskId: task.id,
      output: output.trim(),
      lines
    }
  }

  Store.prototype.mcpCancelBackgroundTask = async function (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      throw new Error(`Task ${args.taskId} not found`)
    }

    const pid = await readTaskPid(task)

    if (pid) {
      await runMonitorCmd(task.tabId,
        `kill ${pid} 2>/dev/null; echo $? > ${task.exitFile}`)
      task.status = 'cancelled'
      task.endTime = Date.now()
      setTabMcpStatus(task.tabId, '')
      return {
        taskId: task.id,
        pid,
        status: 'cancelled',
        message: 'Process killed'
      }
    }

    return {
      taskId: task.id,
      status: 'unknown',
      message: 'PID not found, task may have already finished'
    }
  }

  // Remove remote temp files (log/pid/exit) and untrack the task.
  // Used by the MCP Tasks TTL sweep; safe to call on unknown tasks.
  Store.prototype.mcpCleanupBackgroundTask = async function (args) {
    const task = backgroundTasks.get(args.taskId)
    if (!task) {
      return { success: true, message: 'Task not tracked (already cleaned)' }
    }
    if (isTerminalMoving(task.tabId, refs.get('term-' + task.tabId))) {
      throw new Error('The terminal tab is moving. Retry in its current window.')
    }
    try {
      await runMonitorCmd(task.tabId,
        `rm -f ${task.logFile} ${task.pidFile} ${task.exitFile}`)
    } catch (_) {
      // best-effort remote cleanup
    }
    backgroundTasks.delete(args.taskId)
    setTabMcpStatus(task.tabId, '')
    return { success: true, taskId: args.taskId }
  }

  // ==================== Settings APIs ====================

  Store.prototype.mcpGetSettings = function () {
    const { store } = window
    // Return safe settings (no sensitive data)
    const config = store.config
    const excludeKeys = ['apiKeyAI', 'syncSetting']
    const safeConfig = Object.fromEntries(
      Object.entries(config).filter(([key]) => !excludeKeys.includes(key))
    )
    return safeConfig
  }

  // ==================== SFTP APIs ====================

  Store.prototype.mcpGetSshSftpRef = async function (tabId) {
    const { store } = window
    const resolvedTabId = tabId || store.activeTabId
    if (!resolvedTabId) {
      throw new Error('No active tab')
    }
    const tab = store.tabs.find(t => t.id === resolvedTabId)
    if (!tab) {
      throw new Error(`Tab not found: ${resolvedTabId}`)
    }
    if (tab.type !== 'ssh' && tab.type !== 'ftp') {
      throw new Error(`Tab "${resolvedTabId}" is not an SSH/SFTP tab (type: ${tab.type || 'local'})`)
    }
    const sftpEntry = refs.get('sftp-' + resolvedTabId)
    if (tab.type === 'ssh' && sftpEntry?.sessionEndpoint && !sftpEntry.sftp) {
      await sftpEntry.connectRemote()
    }
    if (!sftpEntry?.sftp) {
      throw new Error(`SFTP not initialized for tab "${resolvedTabId}". Open the SFTP panel first.`)
    }
    return { sftp: sftpEntry.sftp, tab, tabId: resolvedTabId }
  }

  Store.prototype.mcpSftpList = async function (args) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const list = await sftp.list(remotePath)
    return { tabId, host: tab.host, path: remotePath, list }
  }

  Store.prototype.mcpSftpStat = async function (args) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const stat = await sftp.stat(remotePath)
    return { tabId, host: tab.host, path: remotePath, stat }
  }

  Store.prototype.mcpSftpReadFile = async function (args) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const content = await sftp.readFile(remotePath)
    return { tabId, host: tab.host, path: remotePath, content }
  }

  Store.prototype.mcpSftpDel = async function (args) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    // Use stat to determine if it's a file or directory
    const stat = await sftp.stat(remotePath)
    const isDirectory = typeof stat.isDirectory === 'function'
      ? stat.isDirectory()
      : !!stat.isDirectory
    if (isDirectory) {
      await sftp.rmdir(remotePath)
    } else {
      await sftp.rm(remotePath)
    }
    return { success: true, tabId, host: tab.host, path: remotePath, type: isDirectory ? 'directory' : 'file' }
  }

  // ==================== File Transfer APIs ====================

  // A transfer asked for by an MCP client is not the same thing as one asked
  // for by the human in front of the machine: the client may be acting on
  // instructions hidden in a file it was just asked to summarise. So:
  //
  //   1. a destination that the host executes (shell rc, ssh trust store,
  //      autostart) or a source that holds credentials always asks first;
  //   2. whitelist mode asks for every transfer;
  //   3. an overwrite falls through to the ordinary transfer conflict dialog,
  //      because no resolution policy is attached to the transfer item;
  //   4. only `autoConfirmTransfers` (off by default) attaches that policy,
  //      and never for a path covered by 1.
  //
  // Returns the per-transfer `resolvePolicy` to attach, or null.
  Store.prototype.mcpApproveTransfer = async function (spec, transferOptions) {
    const options = transferOptions || {}
    const verdict = decideTransferApproval({
      direction: spec.direction,
      fromPath: spec.fromPath,
      toPath: spec.toPath,
      strict: !!options.strict,
      homeDir: window.pre && window.pre.homeOrTmp
    })
    const sensitive = verdict.reasons.some(reason => reason.code !== 'strict-mode')
    if (verdict.requireApproval) {
      const approved = await confirmMcpTransfer({
        direction: spec.direction,
        fromPath: spec.fromPath,
        toPath: spec.toPath,
        reasons: verdict.reasons,
        host: spec.host
      })
      if (!approved) {
        throw new Error(
          `MCP ${spec.direction} refused by the user: ${spec.fromPath} -> ${spec.toPath}`
        )
      }
    }
    if (!options.autoConfirm || sensitive) {
      return null
    }
    const { conflictPolicy = 'mergeOrOverwriteAll' } = spec
    return normalizeConflictPolicy(conflictPolicy)
  }

  Store.prototype.mcpSftpUpload = async function (args, transferOptions) {
    const { store } = window
    const { sftp, tab, tabId } = await store.mcpGetSshSftpRef(args.tabId)
    const localPath = args.localPath
    const remotePath = args.remotePath
    if (!localPath) {
      throw new Error('localPath is required')
    }
    if (!remotePath) {
      throw new Error('remotePath is required')
    }

    const fromFile = await getLocalFileInfo(localPath)
    const destination = fromFile.isDirectory
      ? null
      : await getRemoteFileInfo(sftp, remotePath).catch(() => null)
    const toPath = destination?.isDirectory
      ? `${remotePath.endsWith('/') ? remotePath : remotePath + '/'}${window.pre.basename(localPath)}`
      : remotePath
    const transferItem = {
      host: tab.host,
      tabType: tab.type || 'ssh',
      typeFrom: 'local',
      typeTo: 'remote',
      fromPath: localPath,
      toPath,
      fromFile: {
        ...fromFile,
        host: tab.host,
        tabType: tab.type || 'ssh',
        tabId,
        title: tab.title
      },
      id: uid(),
      title: tab.title,
      tabId,
      operation: ''
    }

    const resolvePolicy = await store.mcpApproveTransfer({
      direction: 'upload',
      fromPath: localPath,
      toPath,
      conflictPolicy: args.conflictPolicy,
      host: tab.host
    }, transferOptions)
    if (resolvePolicy) {
      transferItem.resolvePolicy = resolvePolicy
    }

    if (!store.addTransferList([transferItem])) throw new Error('File transfer tab unavailable')

    return {
      success: true,
      message: `Upload started: ${localPath} → ${tab.host}:${toPath}`,
      transferId: transferItem.id,
      tabId
    }
  }

  Store.prototype.mcpSftpDownload = async function (args, transferOptions) {
    const { store } = window
    const { sftp, tab, tabId } = await store.mcpGetSshSftpRef(args.tabId) // sftp used for getRemoteFileInfo
    const remotePath = args.remotePath
    const localPath = args.localPath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    if (!localPath) {
      throw new Error('localPath is required')
    }

    const fromFile = await getRemoteFileInfo(sftp, remotePath)
    const transferItem = {
      host: tab.host,
      tabType: tab.type || 'ssh',
      typeFrom: 'remote',
      typeTo: 'local',
      fromPath: remotePath,
      toPath: localPath,
      fromFile: {
        ...fromFile,
        id: uid(),
        isSymbolicLink: false
      },
      id: uid(),
      title: tab.title,
      tabId
    }

    const resolvePolicy = await store.mcpApproveTransfer({
      direction: 'download',
      fromPath: remotePath,
      toPath: localPath,
      conflictPolicy: args.conflictPolicy,
      host: tab.host
    }, transferOptions)
    if (resolvePolicy) {
      transferItem.resolvePolicy = resolvePolicy
    }

    if (!store.addTransferList([transferItem])) throw new Error('File transfer tab unavailable')

    return {
      success: true,
      message: `Download started: ${tab.host}:${remotePath} → ${localPath}`,
      transferId: transferItem.id,
      tabId
    }
  }

  // ==================== Transfer List/History APIs ====================

  Store.prototype.mcpSftpTransferList = function () {
    return deepCopy(window.store.fileTransfers)
  }

  Store.prototype.mcpSftpTransferHistory = function () {
    return deepCopy(window.store.transferHistory)
  }
}
