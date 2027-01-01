/**
 * MCP (Model Context Protocol) handler for store
 * Handles IPC requests from the MCP server widget
 */

import { getMcpTerminalRef } from './mcp-activity.ts'
import { isTerminalMoving } from './quick-command.ts'
import { prepareZmodem, startZmodem } from './mcp-zmodem.ts'
import connections from './mcp-connections.ts'
import terminal from './mcp-terminal.ts'
import execution from './mcp-exec.ts'
import background from './mcp-background.ts'
import sftp from './mcp-sftp.ts'
import type { McpZmodemDownloadArgs, McpZmodemPolicy, McpZmodemUploadArgs } from '../types/mcp-transfer'

type NoArgumentTool =
  | 'list_bookmarks'
  | 'list_bookmark_groups'
  | 'list_tabs'
  | 'get_active_tab'
  | 'open_local_terminal'
  | 'sftp_transfer_list'
  | 'sftp_transfer_history'
  | 'get_settings'

// Keep each tool name coupled to its renderer method's parameters. These
// types are erased, so the dispatch switch stays the only runtime registry.
type McpCall =
  | [toolName: NoArgumentTool, args?: Record<string, never>]
  | [toolName: 'get_bookmark', ...params: Parameters<typeof connections.mcpGetBookmark>]
  | [toolName: 'add_bookmark', ...params: Parameters<typeof connections.mcpAddBookmark>]
  | [toolName: 'edit_bookmark', ...params: Parameters<typeof connections.mcpEditBookmark>]
  | [toolName: 'delete_bookmark', ...params: Parameters<typeof connections.mcpDeleteBookmark>]
  | [toolName: 'open_bookmark', ...params: Parameters<typeof connections.mcpOpenBookmark>]
  | [toolName: 'add_bookmark_group', ...params: Parameters<typeof connections.mcpAddBookmarkGroup>]
  | [toolName: 'switch_tab', ...params: Parameters<typeof connections.mcpSwitchTab>]
  | [toolName: 'close_tab', ...params: Parameters<typeof connections.mcpCloseTab>]
  | [toolName: 'reload_tab', ...params: Parameters<typeof connections.mcpReloadTab>]
  | [toolName: 'duplicate_tab', ...params: Parameters<typeof connections.mcpDuplicateTab>]
  | [toolName: 'open_tab', ...params: Parameters<typeof connections.mcpOpenTab>]
  | [toolName: 'send_terminal_command', ...params: Parameters<typeof terminal.mcpSendTerminalCommand>]
  | [toolName: 'get_terminal_selection', ...params: Parameters<typeof terminal.mcpGetTerminalSelection>]
  | [toolName: 'get_terminal_output', ...params: Parameters<typeof terminal.mcpGetTerminalOutput>]
  | [toolName: 'wait_for_terminal_idle', ...params: Parameters<typeof terminal.mcpWaitForTerminalIdle>]
  | [toolName: 'get_terminal_status', ...params: Parameters<typeof terminal.mcpGetTerminalStatus>]
  | [toolName: 'cancel_terminal_command', ...params: Parameters<typeof terminal.mcpCancelTerminalCommand>]
  | [toolName: 'set_terminal_keepalive', ...params: Parameters<typeof terminal.mcpSetTerminalKeepalive>]
  | [toolName: 'execute_command', ...params: Parameters<typeof execution.mcpExecuteCommand>]
  | [toolName: 'run_background_command', ...params: Parameters<typeof background.mcpRunBackgroundCommand>]
  | [toolName: 'get_background_task_status', ...params: Parameters<typeof background.mcpGetBackgroundTaskStatus>]
  | [toolName: 'get_background_task_log', ...params: Parameters<typeof background.mcpGetBackgroundTaskLog>]
  | [toolName: 'cancel_background_task', ...params: Parameters<typeof background.mcpCancelBackgroundTask>]
  | [toolName: 'cleanup_background_task', ...params: Parameters<typeof background.mcpCleanupBackgroundTask>]
  | [toolName: 'sftp_list', ...params: Parameters<typeof sftp.mcpSftpList>]
  | [toolName: 'sftp_del', ...params: Parameters<typeof sftp.mcpSftpDel>]
  | [toolName: 'sftp_stat', ...params: Parameters<typeof sftp.mcpSftpStat>]
  | [toolName: 'sftp_read_file', ...params: Parameters<typeof sftp.mcpSftpReadFile>]
  | [toolName: 'sftp_upload', ...params: Parameters<typeof sftp.mcpSftpUpload>]
  | [toolName: 'sftp_download', ...params: Parameters<typeof sftp.mcpSftpDownload>]
  | [toolName: 'prepare_zmodem', ...params: Parameters<typeof prepareZmodem>]
  | [toolName: 'zmodem_upload', args: McpZmodemUploadArgs, transferPolicy: McpZmodemPolicy]
  | [toolName: 'zmodem_download', args: McpZmodemDownloadArgs, transferPolicy: McpZmodemPolicy]

// Calls with no required options can target the active tab implicitly.
type WithoutOptions<Call> = Call extends [infer Name, infer Args]
  ? Record<string, never> extends Args ? [toolName: Name, args?: undefined] : never
  : never
type ToolInput = McpCall | WithoutOptions<McpCall>

function defaultOptions (call: ToolInput): asserts call is McpCall {
  call[1] ||= {}
}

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
        if (request?.action !== 'tool-call') return
        // The widget sends an untyped IPC envelope. Unknown names still go
        // through the default branch and each operation checks its own input.
        const { requestId, data } = request
        const call = [data?.toolName, data?.args, data?.transferPolicy] as ToolInput
        window.store.handleMcpToolCall(requestId, ...call)
      } catch (err) {
        // Never let a malformed IPC payload break the UI thread
        console.error('mcp-request dispatch error', err)
      }
    })
  },

  // Handle individual tool calls
  async handleMcpToolCall (requestId: string, ...call: ToolInput): Promise<void> {
    const { store, api } = window
    if (!api?.sendMcpResponse) return
    defaultOptions(call)
    const [toolName, args, transferPolicy] = call

    try {
      let result

      // The task registry follows the terminal on claim. Tell the widget
      // to defer a poll while either renderer is handing over the shell.
      const task = args && typeof args === 'object' && 'taskId' in args ? args : undefined
      if (task?.taskId && 'tabId' in task && typeof task.tabId === 'string' && task.tabId) {
        const term = getMcpTerminalRef(task.tabId)
        // A successful claim can also overtake a request to the old owner.
        if (!term || isTerminalMoving(task.tabId, term) || term.state?.loading) {
          return api.sendMcpResponse({ requestId, result: { tabMoving: true } })
        }
      }

      switch (toolName) {
        // Bookmark operations
        case 'list_bookmarks':
          result = store.mcpListBookmarks()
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
          result = await startZmodem('upload', args, transferPolicy)
          break
        case 'zmodem_download':
          result = await startZmodem('download', args, transferPolicy)
          break

        // Settings operations
        case 'get_settings':
          result = store.mcpGetSettings()
          break

        default:
          throw new Error(`Unknown tool: ${toolName}`)
      }

      api.sendMcpResponse({
        requestId,
        result
      })
    } catch (error) {
      api.sendMcpResponse({
        requestId,
        error: error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : String(error)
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
