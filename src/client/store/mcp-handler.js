/**
 * MCP (Model Context Protocol) handler for store
 * Handles IPC requests from the MCP server widget
 */

import { getTerminalRef } from '../components/common/ref.js'
import { isTerminalMoving } from './quick-command.js'
import { prepareZmodem, startZmodem } from './mcp-zmodem.js'
import connections from './mcp-connections.js'
import terminal from './mcp-terminal.js'
import execution from './mcp-exec.js'
import background from './mcp-background.js'
import sftp from './mcp-sftp.js'

export default {
  // Initialize MCP handler - called when MCP widget is started
  initMcpHandler () {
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
  },

  // Handle individual tool calls
  async handleMcpToolCall (requestId, toolName, args, transferPolicy) {
    const { store } = window
    args = args || {}

    try {
      let result

      // The task registry follows the terminal on claim. Tell the widget
      // to defer a poll while either renderer is handing over the shell.
      if (args.taskId && args.tabId) {
        const term = getTerminalRef(args.tabId)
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
  },

  ...connections,
  ...terminal,
  ...execution,
  ...background,

  mcpGetSettings () {
    const { store } = window
    // Return safe settings (no sensitive data)
    const config = store.config
    const excludeKeys = ['apiKeyAI', 'syncSetting']
    const safeConfig = Object.fromEntries(
      Object.entries(config).filter(([key]) => !excludeKeys.includes(key))
    )
    return safeConfig
  },

  ...sftp
}
