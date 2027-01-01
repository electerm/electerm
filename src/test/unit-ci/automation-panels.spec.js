const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { manage } = require('@electerm/manate')

async function load (name, window, stubs = {}) {
  const input = require.resolve(`../../client/components/${name}.tsx`)
  const { output } = await build({
    input,
    external: id => id !== input,
    write: false,
    output: { format: 'cjs', exports: 'named' }
  })
  const module = { exports: {} }
  runInNewContext(output[0].code, {
    module,
    exports: module.exports,
    window,
    clearTimeout,
    setTimeout: fn => setTimeout(fn, 1000),
    require: id => stubs[id] || {}
  })
  return module.exports
}

test('trigger edits retain IDs and cooldowns while clearing a notify action’s send text', async () => {
  const { buildTriggerFromFormValues } = await load('triggers/trigger-form', {}, { '../../common/uid': () => 'new' })
  const fields = {
    name: 'Ready',
    matchType: 'text',
    matchValue: 'ready',
    actionType: 'notify',
    actionValue: 'old',
    mode: 'once',
    sendEnter: false
  }
  for (const cooldownMs of ['300', 0, null]) {
    const rule = buildTriggerFromFormValues({ id: 7 }, { ...fields, cooldownMs })
    assert.equal(rule.id, 7)
    assert.equal(rule.action.value, '')
    assert.equal(rule.sendEnter, false)
    assert.equal(rule.cooldownMs, cooldownMs ?? 500)
  }
  assert.equal(buildTriggerFromFormValues({ id: '' }, fields).id, 'new')
})

test('batch files resolve nested arguments and wait for the matching transfer before the next step', async () => {
  const events = []
  const steps = [
    { action: 'connect', params: { host: 'example', enableSftp: true } },
    { action: 'command', command: 'original', params: { command: 'override' } },
    { action: 'sftp_upload', params: { localPath: '/source', remotePath: '/target' } },
    { action: 'command', command: 'last' }
  ]
  const store = manage({
    tabs: [],
    transferHistory: [],
    addTab (tab) {
      this.tabs.push(tab)
      setImmediate(() => { this.tabs[0].status = 'success' })
    },
    mcpSftpUpload ({ tabId, localPath, remotePath, conflictPolicy }) {
      events.push([tabId, localPath, remotePath, conflictPolicy])
      setImmediate(() => {
        events.push('finished')
        this.transferHistory.push({ id: 'history', originalId: 'transfer' })
      })
      return { transferId: 'transfer' }
    }
  })
  const logs = []
  const refsStatic = new Map([['batch-op-logs', { setLogs: state => logs.push(state.status) }]])
  const getTerminalRef = id => ({
    term: {}, attachAddon: {}, runQuickCommand: text => events.push([id, text])
  })
  const fs = { readFile: async () => JSON.stringify(steps) }
  const { default: Runner } = await load('batch-op/batch-op-runner', { store, fs }, {
    react: require('react'),
    '@electerm/manate': require('@electerm/manate'),
    '../common/ref': { refsStatic, getTerminalRef },
    '../../common/uid': () => 'tab',
    '../../common/constants': { statusMap: { success: 'success', error: 'error' } },
    '../../common/error-text': require('../../client/common/error-text.ts'),
    '../../common/ssh-auth-fields.ts': require('../../client/common/parse-quick-connect.ts')
  })
  const runner = new Runner()
  await runner.runBatchOpFromFile('workflow.json')
  assert.deepEqual(events, [
    ['tab', 'override'], ['tab', '/source', '/target', 'mergeOrOverwriteAll'],
    'finished', ['tab', 'last']
  ])
  assert.deepEqual(logs, ['running', 'running', 'running', 'running', 'completed'])
  assert.equal(runner.steps[2].result.transferId, 'transfer')
})
