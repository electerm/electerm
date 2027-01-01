import { currentTerminal, requireWritable, setTabMcpStatus } from '../../client/store/mcp-activity.ts'

const { store } = window
const tabId = store.activeTabId
store.hasMcpTerminalActivity(tabId) satisfies boolean
setTabMcpStatus(tabId, 'waiting')
const { term } = currentTerminal(tabId)
// @ts-expect-error A tab can exist before its terminal has connected.
term.attachAddon._sendData('')
requireWritable(term)
term.attachAddon._sendData('')
term.term.getSelection() satisfies string

store.mcpSendTerminalCommand({ command: 'pwd', inputOnly: true }).success satisfies true
store.mcpGetTerminalSelection({ tabId }).selection satisfies string
store.mcpGetTerminalOutput({ lines: 5 }).cursorY satisfies number
const status = store.mcpGetTerminalStatus({})
status.executionMode satisfies 'exec' | 'pty' | 'unknown'
status.shellVersion satisfies string | null
status.isIdle satisfies boolean
store.mcpSetTerminalKeepalive({ enabled: false }).keepalive satisfies boolean
store.mcpCancelTerminalCommand({ tabId }).tabId satisfies string
store.mcpWaitForTerminalIdle({ timeout: 1000, minWait: 0, lines: 5 }).then(result => {
  result.output satisfies string
  if (result.timedOut) result.message satisfies string
})

store.mcpExecuteCommandPty({ command: 'pwd', tabId, timeoutMs: 500 }).then(result => {
  result.stderrMerged satisfies true
})
store.mcpExecuteCommand({ command: 'pwd', mode: 'exec', maxOutputBytes: 100 }).then(result => {
  result.stdout satisfies string
  result.mode satisfies 'exec' | 'pty'
  result.truncated satisfies boolean
  // @ts-expect-error A timeout or missing SSH exit status can leave the code null.
  result.exitCode.toFixed()
})

// @ts-expect-error Only supported activity states can be shown in the tab title.
setTabMcpStatus(tabId, 'started')
// @ts-expect-error Input mode alone does not specify a command.
store.mcpSendTerminalCommand({ inputOnly: true })
// @ts-expect-error A keepalive change requires an explicit boolean.
store.mcpSetTerminalKeepalive({ enabled: 'false' })
// @ts-expect-error Tab IDs are strings.
store.mcpGetTerminalOutput({ tabId: 1 })
// @ts-expect-error Idle waiting takes timeout, not the execution tool's timeoutMs.
store.mcpWaitForTerminalIdle({ timeoutMs: 500 })
// @ts-expect-error The internal PTY poller needs an explicit timeout.
store.mcpExecuteCommandPty({ command: 'pwd' })
// @ts-expect-error Other execution modes are not supported.
store.mcpExecuteCommand({ command: 'pwd', mode: 'ssh' })
