const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup (t) {
  const replies = []
  const subscribe = t.mock.fn()
  const window = {
    pre: { ipcOnEvent: subscribe },
    api: { sendMcpResponse: reply => replies.push(reply) }
  }
  const active = { state: { loading: false } }
  const store = window.store = await load('mcp-handler', window, {
    './quick-command.ts': { isTerminalMoving: () => false },
    './mcp-activity.ts': { getMcpTerminalRef: () => active }
  })
  return { store, active, subscribe, replies }
}

test('direct MCP calls default missing options to the active tab', async t => {
  const { store, replies } = await setup(t)
  store.mcpReloadTab = args => args.tabId || 'active'
  store.mcpGetTerminalOutput = args => args.tabId || 'active'
  await store.handleMcpToolCall('reload', 'reload_tab')
  await store.handleMcpToolCall('output', 'get_terminal_output', null)
  assert.deepEqual(replies.map(reply => reply.result), ['active', 'active'])
})

test('renderer subscribes once and sends one correlated reply per tool call', async t => {
  const { store, subscribe, replies } = await setup(t)
  store.initMcpHandler()
  store.initMcpHandler()
  assert.equal(subscribe.mock.callCount(), 1)
  const [channel, receive] = subscribe.mock.calls[0].arguments
  assert.equal(channel, 'mcp-request')
  receive(null, null)
  receive(null, { action: 'other' })
  assert.equal(replies.length, 0)
  const tabs = [{ id: '1' }]
  store.mcpListTabs = () => tabs
  receive(null, { action: 'tool-call', requestId: 'list', data: { toolName: 'list_tabs' } })
  assert.equal(replies[0].requestId, 'list')
  assert.equal(replies[0].result, tabs)
  receive(null, { action: 'tool-call', requestId: 'bad', data: { toolName: 'unknown' } })
  assert.equal(replies[1].requestId, 'bad')
  assert.match(replies[1].error, /Unknown tool/)
  store.mcpListTabs = () => { throw new Error('not ready') }
  await store.handleMcpToolCall('failed', 'list_tabs')
  assert.equal(replies[2].error, 'not ready')
  assert.equal(replies.length, 3)
})

test('a moving task is deferred and each file transfer keeps its own policy', async t => {
  const { store, active, replies } = await setup(t)
  active.state.loading = true
  store.mcpGetBackgroundTaskStatus = t.mock.fn(async () => 'ready')
  const task = { taskId: 'id', tabId: 'tab' }
  await store.handleMcpToolCall('before', 'get_background_task_status', task)
  assert.equal(replies[0].result.tabMoving, true)
  assert.equal(store.mcpGetBackgroundTaskStatus.mock.callCount(), 0)
  active.state.loading = false
  await store.handleMcpToolCall('after', 'get_background_task_status', task)
  assert.equal(replies[1].result, 'ready')
  const args = { remotePath: '/notes', localPath: '/tmp/notes' }
  const policy = { strict: true }
  store.mcpSftpDownload = t.mock.fn(async () => 'done')
  await store.handleMcpToolCall('file', 'sftp_download', args, policy)
  const call = store.mcpSftpDownload.mock.calls[0]
  assert.equal(call.arguments[0], args)
  assert.equal(call.arguments[1], policy)
  assert.equal(replies[2].result, 'done')
})

test('background task handoff derives file paths locally and releases only the requested tab', async t => {
  const clear = t.mock.fn()
  const store = await load('mcp-background', {}, {
    './mcp-activity.ts': { withTerminalActivity: fn => fn, setTabMcpStatus: clear }
  })
  const saved = { id: 'bg-42-one', tabId: 'old', logFile: '/old', startTime: 1, status: 'running' }
  store.restoreMcpBackgroundTasks('new', [saved, { id: 'invalid' }])
  store.restoreMcpBackgroundTasks('other', [{ ...saved, id: 'bg-43-two' }])
  const rows = store.getMcpBackgroundTasks('new')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].logFile, '/tmp/electerm-bg-42-one.log')
  assert.equal(rows[0].tabId, 'new')
  assert.equal(saved.tabId, 'old')
  store.releaseMcpBackgroundTasks('new')
  assert.deepEqual(Array.from(clear.mock.calls[0].arguments), ['new', ''])
  assert.equal(store.getMcpBackgroundTasks('new').length, 0)
  assert.equal(store.getMcpBackgroundTasks('other').length, 1)
})
