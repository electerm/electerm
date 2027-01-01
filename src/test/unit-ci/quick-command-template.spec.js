const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

// Load the renderer store in Node with its UI-only dependencies stubbed.
async function loadQuickCommandStore () {
  const stubs = new Map([
    ['../common/constants', `
      export const settingMap = {}, qmSortByFrequencyKey = "", qmGroupByLabelKey = "", qmCollapsedLabelsKey = "", isWin = false,
        terminalWebType = "web", terminalFtpType = "ftp", remoteDesktopTypes = new Set(["rdp"])
    `],
    ['../components/common/message', 'export default { warning () {} }'],
    ['./transfer-list', 'export const offeredTabs = new Set()'],
    ['../common/clipboard', 'export const readClipboardAsync = async () => window.clipboardText']
  ])
  const hook = registerHooks({
    resolve (specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/client/store/quick-command.ts')) {
        if (stubs.has(specifier)) {
          return { url: 'data:text/javascript,' + stubs.get(specifier), shortCircuit: true }
        }
        if (specifier.startsWith('../')) {
          return resolveClientImport(specifier, context, nextResolve)
        }
      }
      return nextResolve(specifier, context)
    }
  })
  try {
    const { default: quickCommand } = await import('../../client/store/quick-command.ts')
    const { pendingTabMoves } = await import('../../client/components/common/ref.ts')
    const refs = window.refs = new Map()
    const { offeredTabs } = await import('data:text/javascript,' + stubs.get('./transfer-list'))
    return { store: { ...quickCommand }, refs, pendingTabMoves, offeredTabs }
  } finally {
    hook.deregister()
  }
}

test('{{clipboard}} sends the clipboard text unchanged', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs } = await loadQuickCommandStore()
  const sent = []
  refs.set('term-tab1', { attachAddon: { _sendData: data => sent.push(data) } })
  window.store = Object.assign(store, {
    activeTabId: 'tab1',
    editQuickCommand () {},
    currentQuickCommands: [{
      id: 'qm1',
      name: 'paste',
      commands: [{ command: 'run {{clipboard}} end', enter: false, delay: 0 }]
    }]
  })
  for (const text of ['kill $$', "awk '/a$/'", "grep 'x$' f", 'echo $&', 'pa$$w0rd', 'title: {{date}} {{time}}', '{{clipboard}}', 'plain']) {
    sent.length = 0
    window.clipboardText = text
    await store.runQuickCommandItem('qm1')
    assert.equal(sent.join(''), `run ${text} end`)
  }

  // the command's own templates are still filled in, each time they appear
  sent.length = 0
  window.clipboardText = '{{time}}'
  store.currentQuickCommands[0].commands[0].command = '{{time}} {{clipboard}} {{time}} {{other}}'
  await store.runQuickCommandItem('qm1')
  assert.match(sent.join(''), /^(\d+) {{time}} \1 {{other}}$/)
})

test('tab moves see runs before they appear in the UI and protect recordings', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs } = await loadQuickCommandStore()
  refs.set('term-A', { attachAddon: {} })
  window.store = Object.assign(store, {
    activeTabId: 'A',
    editQuickCommand () {},
    currentQuickCommands: [{
      id: 'qm',
      commands: [{ command: 'first', delay: 1000 }, { command: 'second' }]
    }]
  })
  const done = store.runQuickCommandItem('qm')
  assert.equal(store.runningQuickCommands, undefined)
  assert.equal(store.hasQuickCommandActivity('A'), true)
  assert.equal(store.hasQuickCommandActivity('B'), false)
  store.stopQuickCommand()
  await done
  assert.equal(store.hasQuickCommandActivity('A'), false)

  store.startQuickCommandRecording()
  assert.equal(store.hasQuickCommandActivity('A'), true)
  assert.equal(store.hasQuickCommandActivity('B'), false)
  store.stopQuickCommandRecording(false)
  assert.equal(store.hasQuickCommandActivity('A'), false)
})

test('a moving tab rejects new commands and recordings without a partial batch', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs, pendingTabMoves, offeredTabs } = await loadQuickCommandStore()
  const tab = { id: 'moving' }
  const socket = {}
  const sent = []
  const attachAddon = { socket: {} }
  refs.set('term-moving', { props: { tab }, socket, attachAddon, runQuickCommand: cmd => sent.push(cmd) })
  refs.set('term-other', { attachAddon: {}, runQuickCommand: cmd => sent.push(cmd) })
  window.store = Object.assign(store, {
    activeTabId: tab.id,
    editQuickCommand: () => assert.fail('blocked command was counted'),
    currentQuickCommands: [{ id: 'qm', command: 'first' }]
  })
  socket.moving = true
  assert.equal(store.runQuickCommandItem('qm'), undefined)
  socket.moving = false
  attachAddon.socket.moving = true
  store.runQuickCommand('suspended')
  attachAddon.socket.moving = false
  offeredTabs.add(tab.id)
  assert.equal(store.runQuickCommandItem('qm', ['other', tab.id]), undefined)
  store.runQuickCommand('blocked')
  store.startQuickCommandRecording()
  assert.equal(store.hasQuickCommandActivity(tab.id), false)
  store.runQuickCommand('allowed', false, 'other')
  offeredTabs.delete(tab.id)
  pendingTabMoves.set(tab, {})
  store.runQuickCommand('pending')
  pendingTabMoves.delete(tab)
  store.runQuickCommand('resumed')
  assert.deepEqual(sent, ['allowed', 'resumed'])
})

test('batch commands wait for every incoming terminal to attach, then retry once', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs, pendingTabMoves } = await loadQuickCommandStore()
  const tab = { id: 'incoming' }
  const sent = []
  const addon = id => ({ _sendData: data => sent.push([id, data]) })
  refs.set('term-ready', { attachAddon: addon('ready') })
  let count = 0
  window.store = Object.assign(store, {
    activeTabId: 'ready',
    tabs: [{ id: 'ready' }, tab, { id: 'site', type: 'web' }],
    editQuickCommand: () => { count++ },
    currentQuickCommands: [{ id: 'qm', commands: [{ command: 'echo hi', delay: 0 }] }]
  })
  const run = () => store.runQuickCommandItem('qm', ['ready', 'site', 'closed', tab.id])
  pendingTabMoves.set(tab, {})
  assert.equal(run(), undefined)
  const incoming = { props: { tab } }
  refs.set('term-incoming', incoming)
  assert.equal(run(), undefined)
  pendingTabMoves.delete(tab)
  assert.equal(run(), undefined)
  incoming.attachAddon = { ...addon(tab.id), socket: { attached: false } }
  assert.equal(run(), undefined)
  incoming.attachAddon.socket.attached = true
  incoming.attachAddon.disposed = true
  assert.equal(run(), undefined)
  assert.equal(count, 0)
  assert.deepEqual(sent, [])

  incoming.attachAddon = addon(tab.id)
  await run()
  assert.equal(count, 1)
  assert.deepEqual(sent, [['ready', 'echo hi\r'], [tab.id, 'echo hi\r']])
})

test('a shared prompt can split into separately stopped, cancelled and answered tabs', async t => {
  global.window = { translate: s => s }
  const { store, refs } = await loadQuickCommandStore()
  const ids = ['a', 'b', 'c']
  const sent = []
  for (const id of ids) {
    refs.set('term-' + id, { attachAddon: { _sendData: data => sent.push([id, data]) } })
  }
  window.store = Object.assign(store, {
    activeTabId: 'a',
    tabs: ids.map(id => ({ id, title: id })),
    editQuickCommand () {},
    currentQuickCommands: [{ id: 'qm', commands: [{ type: 'prompt', text: 'Name', delay: 0 }] }]
  })
  assert.equal(store.runQuickCommandItem('qm', []), undefined)
  const done = store.runQuickCommandItem('qm', ids)
  t.after(async () => {
    ids.forEach(id => store.stopQuickCommand(id))
    await done
    delete global.window
  })
  await Promise.resolve()
  const [shared] = store.qmPrompts
  assert.equal(store.qmPrompts.length, 1)
  assert.equal(shared.shared, true)
  assert.equal('resolve' in shared || 'onShared' in shared, false)
  store.setQmPromptShared(shared.id, false)
  assert.deepEqual(store.qmPrompts.map(p => p.tabTitle), ['1. a', '2. b', '3. c'])
  store.stopQuickCommand('a')
  const [second, third] = store.qmPrompts
  store.answerQmPrompt(second.id, null)
  store.answerQmPrompt(third.id, 'guest')
  assert.deepEqual((await done).map(r => r.status), ['stopped', 'cancelled', 'done'])
  assert.deepEqual(sent, [['c', 'guest\r']])
  assert.deepEqual(store.qmPrompts, [])
  assert.equal(ids.some(id => store.hasQuickCommandActivity(id)), false)
})

test('recording keeps keystrokes private until save and publishes only count changes', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs } = await loadQuickCommandStore()
  window.store = Object.assign(store, { activeTabId: 'a', qmRecordedSteps: null })
  refs.set('term-a', {})
  store.startQuickCommandRecording()
  store.recordQuickCommandInput('a', 'p')
  const summary = store.qmRecording
  assert.deepEqual(summary, { tabId: 'a', count: 1 })
  store.recordQuickCommandInput('b', 'ignored')
  store.recordQuickCommandInput('a', 'wd\r')
  assert.equal(store.qmRecording, summary)
  assert.equal(store.qmRecordedSteps, null)
  store.stopQuickCommandRecording()
  assert.equal(store.qmRecording, null)
  assert.deepEqual(store.qmRecordedSteps.map(step => [step.command, step.enter]), [['pwd', true]])
})

test('numeric and string command IDs select and count distinct imported rows', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { normalizeImportIds } = await import('../../client/common/validate-import-ids.ts')
  const { store, refs } = await loadQuickCommandStore()
  const sent = []
  const counted = []
  refs.set('term-tab1', { attachAddon: { _sendData: data => sent.push(data) } })
  window.store = Object.assign(store, {
    activeTabId: 'tab1',
    editQuickCommand: id => counted.push(id),
    filterBatchInputSelectedTabIds () {},
    currentQuickCommands: normalizeImportIds([
      { id: 42, commands: [{ command: 'first', delay: 0 }] },
      { id: '42', commands: [{ command: 'second', delay: 0 }] }
    ], 'quickCommands')
  })
  for (const id of ['42', 42]) {
    store.openQmRunInTabs(id)
    await store.runQuickCommandItem(store.qmRunInTabsId)
  }
  assert.deepEqual(sent, ['second\r', 'first\r'])
  assert.deepEqual(counted, ['42', 42])
})
