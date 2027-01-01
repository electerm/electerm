const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadStoreModule } = require('../common/load-store-actions')

// Only the dispatcher runs here. No provider, live terminal or connection.
async function setup () {
  const requests = []
  const sent = []
  const store = {
    activeTabId: 'current',
    mcpOpenTab: args => sent.push({ ...args }),
    mcpAddBookmark: args => sent.push({ ...args }),
    mcpSftpList: args => sent.push({ ...args }),
    mcpSwitchTab: args => sent.push({ ...args }),
    mcpSetTerminalKeepalive: args => sent.push({ ...args })
  }
  const other = { function: { name: 'unused' } }
  const { executeToolCall } = await loadStoreModule('../components/ai/agent-tools', { store }, {
    '../../common/bookmark-schemas': require('../../client/common/bookmark-schemas.ts'),
    '../../common/zod': require('../../client/common/zod.ts'),
    './agent-creators': { addThemeTool: other, addQuickCommandTool: other },
    './agent-bookmarks': { bookmarkEditFieldsTool: other, editBookmarkTool: other, deleteBookmarksTool: other },
    './agent-permission-preferences': { readAgentApprovalMode: () => 'manual' },
    './agent-approval': {
      requestAgentApproval: async request => {
        requests.push(request)
        store.activeTabId = 'different'
        return 'once'
      }
    }
  })
  const controller = new AbortController()
  const call = (name, args) => executeToolCall(name, args, { signal: controller.signal, onStart () {} })
  return { call, requests, sent, controller }
}

test('agent connection tools keep per-protocol options and reject inconsistent endpoints', async () => {
  const { call, sent, requests } = await setup()
  await call('open_tab', { type: 'local' })
  await call('add_bookmark', { type: 'web', web: { url: 'https://example.test', title: 'test' } })
  await call('open_tab', { type: 'serial', serial: { path: '/dev/fixture', baudRate: 9600 } })
  await call('open_tab', { type: 'ssh', ssh: { host: 'example.test', port: 2222 } })
  assert.equal(requests.length, 4)
  assert.deepEqual(sent, [
    { type: 'local' },
    { type: 'web', url: 'https://example.test', title: 'test' },
    { type: 'serial', path: '/dev/fixture', baudRate: 9600 },
    { type: 'ssh', host: 'example.test', port: 2222 }
  ])
  await assert.rejects(call('open_tab', { type: 'local', local: { type: 'web' } }), /Mismatched/)
  await assert.rejects(call('add_bookmark', { type: 'web', web: { url: 123 } }), /url/)
  await assert.rejects(call('open_tab', { type: 'constructor' }), /Unknown bookmark type/)
  assert.equal(sent.length, 4)
})

test('agent tools dispatch to the reviewed tab and stop on malformed input or cancellation', async () => {
  const { call, sent, requests, controller } = await setup()
  await call('sftp_list', { remotePath: '/fixture' })
  assert.equal(requests.length, 0)
  await call('set_terminal_keepalive', { enabled: false })
  assert.equal(requests[0].args.tabId, 'current')
  await assert.rejects(call('set_terminal_keepalive', { enabled: 'false' }), /enabled/)
  await assert.rejects(call('switch_tab', { tabId: {} }), /tabId/)
  await assert.rejects(call('sftp_list', { remotePath: [] }), /remotePath/)
  controller.abort()
  assert.equal(await call('switch_tab', { tabId: 'next' }), null)
  assert.deepEqual(sent, [
    { remotePath: '/fixture', tabId: 'current' },
    { enabled: false, tabId: 'current' }
  ])
})
