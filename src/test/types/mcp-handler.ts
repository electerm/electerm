import type { McpBackgroundTask } from '../../client/types/tab-move'

const { store } = window
const { activeTabId: tabId } = store
store.initMcpHandler()
store.handleMcpToolCall('req', 'get_settings') satisfies Promise<void>
store.handleMcpToolCall('req', 'get_bookmark', { id: 5 })
store.handleMcpToolCall('req', 'reload_tab')
store.handleMcpToolCall('req', 'get_terminal_output')
store.handleMcpToolCall('req', 'get_terminal_output', { tabId, lines: 5 })
store.handleMcpToolCall('req', 'get_background_task_log', { taskId: 'job', lines: 0 })
store.handleMcpToolCall('req', 'sftp_stat', { tabId, remotePath: '/notes' })
const tasks = store.getMcpBackgroundTasks(tabId) satisfies McpBackgroundTask[]
store.releaseMcpBackgroundTasks(tabId)
store.restoreMcpBackgroundTasks(tabId, tasks)
const info = await store.mcpGetBackgroundTaskStatus({ taskId: 'job' })
info.id.trim()
const log = await store.mcpGetBackgroundTaskLog({ taskId: 'job', lines: 1 })
log.output.trim()
// @ts-expect-error Public tool names differ from the renderer method names.
store.handleMcpToolCall('req', 'mcpListTabs')
// @ts-expect-error Close requires an explicit tab target.
store.handleMcpToolCall('req', 'close_tab')
// @ts-expect-error A file operation requires the corresponding path.
store.handleMcpToolCall('req', 'sftp_stat', { tabId })
// @ts-expect-error Only a prepared transfer has a pinned target and approval.
store.handleMcpToolCall('req', 'zmodem_upload', { tabId, files: ['notes'] })
// @ts-expect-error Job IDs originate from the task registry.
store.mcpGetBackgroundTaskStatus({ taskId: 5 })
// @ts-expect-error The line limit must be numeric.
store.mcpGetBackgroundTaskLog({ taskId: 'job', lines: '5' })
