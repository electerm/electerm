const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { spawnSync } = require('node:child_process')

let zmodemCommand, prepareZmodem, startZmodem, TransferClientBase

before(async () => {
  global.window = {}
  const stubs = {
    '../components/terminal/idle-shell.ts': 'export const getIdleShellInfo = async () => window.shell && ({ shell: window.shell, windowsPaths: window.windowsPaths, commandFinished: () => !!window.shell })',
    '../../common/choose-save-folder.ts': 'export const chooseSaveDirectory = async () => "manual"',
    '../sftp/file-read.ts': 'export const getLocalFileInfo = async () => ({})'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
      return next(name, context)
    }
  })
  try {
    ;({ zmodemCommand, prepareZmodem, startZmodem } = await import('../../client/store/mcp-zmodem.ts'))
    ;({ TransferClientBase } = await import('../../client/components/terminal/transfer-client-base.ts'))
  } finally {
    hook.deregister()
  }
})

const remoteFiles = ['项目 (2026).zip', "John's notes.txt", 'Tom & Jerry', '$100 invoice', 'semi;colon', '-draft']
const download = { remoteFiles, saveFolder: '/downloads' }
const expected = [...remoteFiles.slice(0, -1), './-draft']

test('POSIX and PowerShell quote each argument, upload never types local paths', () => {
  const args = { ...download, remoteFiles: ["a'b", 'a $b'], protocol: 'trzsz' }
  assert.equal(zmodemCommand('download', args, 'bash'), "tsz 'a'\"'\"'b' 'a $b'")
  assert.equal(zmodemCommand('download', args, 'pwsh'), "tsz 'a''b' 'a $b'")
  assert.equal(zmodemCommand('download', args, 'fish'), "tsz 'a\\'b' 'a $b'")
  assert.equal(zmodemCommand('download', args, 'cmd'), 'tsz "a\'b" "a $b"')
  assert.equal(zmodemCommand('upload', { files: remoteFiles }, 'bash'), 'rz')
  assert.equal(zmodemCommand('upload', { files: remoteFiles, protocol: 'trzsz' }, 'pwsh'), 'trz')
})

for (const shell of ['sh', 'pwsh']) {
  test('ordinary names arrive as literal arguments in ' + shell, t => {
    const line = zmodemCommand('download', download, shell)
    const args = shell === 'sh'
      ? ['-c', 'sz() { printf "%s\\n" "$@"; }; ' + line]
      : ['-NoProfile', '-NonInteractive', '-Command', 'function sz { $args }; ' + line]
    const result = spawnSync(shell, args, { encoding: 'utf8' })
    if (result.error?.code === 'ENOENT') return t.skip(shell + ' not installed')
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.stdout.trimEnd().split(/\r?\n/), expected)
  })
}

test('rejects unsafe or unsupported input for the whole batch', () => {
  for (const [shell, file] of [
    ['bash', 'a\nb'], ['bash', 'a\rb'], ['sh', 'a\tb'], ['zsh', 'a\x1bb'], ['fish', '\x7f'],
    ['pwsh', 'a\u2019b'], ['cmd', 'a%b'], ['cmd', 'a!b'], ['cmd', 'a"b'], ['unknown', 'x']
  ]) {
    assert.throws(() => zmodemCommand('download', { ...download, remoteFiles: ['ok', file] }, shell))
  }
  assert.throws(() => zmodemCommand('upload', { files: [] }, 'sh'))
})

function setup (t, init) {
  const sent = []
  const approvals = []
  const term = { socket: new EventTarget(), batchInput: line => sent.push(line) }
  init?.(term, sent)
  for (const key of ['zmodemClient', 'trzszClient']) {
    const client = new TransferClientBase(term)
    client.init(term.socket)
    term[key] = client
    t.after(() => client.destroy())
  }
  window.shell = 'bash'
  window.windowsPaths = false
  window.refs.set('term-one', term)
  window.store = {
    activeTabId: 'one',
    tabs: [{ id: 'one', host: 'example.org' }],
    mcpApproveTransfer: async (spec, policy) => approvals.push({ spec, policy })
  }
  return { term, sent, approvals }
}

test('download gates the destination folder once and hands the approved names to the selected session', async t => {
  const { term, sent, approvals } = setup(t)
  const args = { ...download, remoteFiles: ['/a/data, notes', '/b/.profile'], protocol: 'trzsz' }
  const { tabId, command } = await prepareZmodem({ ...args, direction: 'download' })
  const policy = { approvedCommand: command, expiresAt: Date.now() + 30000 }
  window.store.activeTabId = 'two'
  await startZmodem('download', { ...args, tabId }, policy)
  assert.deepEqual(approvals.map(a => a.spec), [{
    direction: 'download',
    fromPath: ['/a/data, notes', '/b/.profile'],
    toPath: '/downloads',
    isDirectory: true,
    host: 'example.org'
  }])
  assert.ok(approvals.every(a => a.policy === policy))
  assert.deepEqual(term.trzszClient.pendingMcpSelection, {
    saveFolder: '/downloads',
    allowedNames: ['data, notes', '.profile']
  })
  assert.deepEqual(sent, [command])
  assert.equal(await term.zmodemClient.openSaveFolderSelect(), 'manual')
  assert.equal(await term.trzszClient.openSaveFolderSelect(), '/downloads')
  assert.equal(await term.trzszClient.openSaveFolderSelect(), 'manual')
})

test('download preserves literal POSIX names and recognizes Windows path separators', async t => {
  const { term } = setup(t)
  for (const [shell, windowsPaths, files, names] of [
    ['bash', false, ['/tmp/part\\report.txt', '/tmp/   '], ['part\\report.txt', '   ']],
    ['pwsh', false, ['/tmp/part\\report.txt', 'C:log'], ['part\\report.txt', 'C:log']],
    ['pwsh', true, ['C:\\tmp\\report.txt', 'C:/tmp/info.txt', 'C:log'], ['report.txt', 'info.txt', 'log']],
    ['cmd', true, ['D:data.txt'], ['data.txt']]
  ]) {
    window.shell = shell
    window.windowsPaths = windowsPaths
    const args = { ...download, tabId: 'one', remoteFiles: files }
    const approvedCommand = zmodemCommand('download', args, shell)
    await startZmodem('download', args, { approvedCommand, expiresAt: Date.now() + 30000 })
    assert.deepEqual(term.zmodemClient.pendingMcpSelection.allowedNames, names)
    term.zmodemClient.clearMcpSelection()
  }
})

test('a slow download keeps its approval until the handshake or a return to the prompt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { term } = setup(t)
  let parsed
  term.term = {
    write () {},
    focus () {},
    onWriteParsed (listener) {
      parsed = listener
      return { dispose () { parsed = null } }
    }
  }
  const client = term.zmodemClient
  const messages = []
  client.sendToServer = msg => messages.push(msg)
  window.store.config = { terminalDownloadDirectory: '/default' }
  const args = { ...download, remoteFiles: ['/a/notes'], tabId: 'one' }
  const approvedCommand = zmodemCommand('download', args, 'bash')
  const start = () => startZmodem('download', args, { approvedCommand, expiresAt: Date.now() + 30000 })

  await start()
  window.shell = ''
  await parsed()
  t.mock.timers.tick(31000)
  await client.onReceiveStart('slow')
  assert.deepEqual(messages, [{
    event: 'set-save-path', receiveId: 'slow', path: '/downloads', allowedNames: ['notes']
  }])
  assert.equal(parsed, null)
  client.onSessionEnd()

  // If sz was missing, a new idle prompt retires the unused selection.
  window.shell = 'bash'
  await start()
  await parsed()
  assert.equal(parsed, null)
  assert.equal(client.pendingMcpSelection, null)
})

test('a final socket close releases pending downloads and their prompt listeners', async t => {
  const { term } = setup(t)
  const offPrompt = t.mock.fn()
  const dispose = t.mock.fn()
  term.cmdAddon = { onPrompt: () => offPrompt }
  term.term = { onWriteParsed: () => ({ dispose }) }
  const args = { ...download, protocol: 'trzsz', tabId: 'one' }
  const approvedCommand = zmodemCommand('download', args, 'bash')
  await startZmodem('download', args, { approvedCommand, expiresAt: Date.now() + 30000 })
  term.socket.dispatchEvent(new Event('reattaching'))
  assert.ok(term.trzszClient.pendingMcpSelection)
  term.socket.dispatchEvent(new Event('close'))
  assert.equal(term.trzszClient.pendingMcpSelection, null)
  assert.equal(offPrompt.mock.callCount(), 1)
  assert.equal(dispose.mock.callCount(), 1)
})

test('broadcast sends ordinary input to both panes but keeps MCP commands and control frames in one', async t => {
  const { installSocketSender } = require('../../client/components/terminal/terminal-socket-events.ts')
  const { captureBroadcastTargets, broadcastToTargets } = require('../../client/components/terminal/startup-broadcast.ts')
  const { build } = require('rolldown')
  const input = require.resolve('../../client/components/terminal/mixins/term-attach.ts')
  const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
  const mixins = {}
  require('node:vm').runInNewContext(output[0].code, { exports: mixins, require: () => ({}) })
  const other = []
  const targets = new Map([['term-two', { socket: { readyState: 1, send: data => other.push(data) } }]])
  const { term, sent } = setup(t, (pane, sent) => {
    Object.assign(pane, mixins.attachMixin, {
      id: 'term-one',
      props: { broadcastInput: true },
      isActiveTerminal: () => true,
      canReceiveBroadcast: () => true,
      resetTypedLine () {},
      clearUserTypeExit () {},
      attachAddon: { _sendData: data => pane.socket.send(data) },
      broadcastSocketData: data => broadcastToTargets(data, captureBroadcastTargets(pane, targets))
    })
    Object.assign(pane.socket, { readyState: 1, send: data => sent.push(data) })
    installSocketSender(pane)
  })
  window.store.config = {}
  term.zmodemClient.getActionName = () => 'zmodem-event'
  const args = { ...download, tabId: 'one', remoteFiles: ['notes'] }
  const approvedCommand = zmodemCommand('download', args, 'bash')
  await startZmodem('download', args, { approvedCommand, expiresAt: Date.now() + 30000 })
  await term.zmodemClient.onReceiveStart('current')
  term.socket.send('typing')
  assert.deepEqual(other, ['typing'])
  assert.equal(sent[0], approvedCommand + '\r')
  assert.deepEqual(JSON.parse(sent[1]), {
    action: 'zmodem-event', event: 'set-save-path', receiveId: 'current', path: '/downloads', allowedNames: ['notes']
  })
  assert.equal(sent[2], 'typing')
})

test('a refusal on the last upload cancels the entire batch before selection or input', async t => {
  const { term, sent } = setup(t)
  const files = ['notes', '/home/user/.ssh/id_rsa']
  const args = { files, tabId: 'one' }
  window.store.mcpApproveTransfer = async spec => {
    if (spec.fromPath === files[1]) throw new Error('refused')
  }
  const policy = { approvedCommand: 'rz', expiresAt: Date.now() + 30000 }
  await assert.rejects(startZmodem('upload', args, policy), /refused/)
  assert.deepEqual(sent, [])
  assert.ok(!term.zmodemClient.pendingMcpSelection)
  window.store.mcpApproveTransfer = async () => {}
  await startZmodem('upload', args, policy)
  assert.deepEqual(sent, ['rz'])
  assert.deepEqual((await term.zmodemClient.openFileSelect()).map(f => f.path), files)
})

test('rechecks the line, prompt and connection after approval', async t => {
  const { term, sent } = setup(t)
  const args = { ...download, tabId: 'one' }
  const policy = { approvedCommand: zmodemCommand('download', args, 'bash'), expiresAt: Date.now() + 30000 }
  for (const shell of ['pwsh', '']) {
    window.shell = shell
    await assert.rejects(startZmodem('download', args, policy))
  }
  window.shell = 'bash'
  window.store.mcpApproveTransfer = async () => { term.socket = {} }
  await assert.rejects(startZmodem('download', args, policy))
  assert.deepEqual(sent, [])
  assert.ok(!term.zmodemClient.pendingMcpSelection)
})

test('an approval completed during or after a tab move cannot arm the source client', async t => {
  const { term, sent } = setup(t)
  const args = { files: ['notes'], tabId: 'one' }
  const policy = { approvedCommand: 'rz', expiresAt: Date.now() + 30000 }
  const select = t.mock.method(term.zmodemClient, 'setMcpSelection')
  // The last shell probe still returns bash. Recheck ownership and the
  // socket before acting on that answer, even if the old ref still exists.
  window.store.mcpApproveTransfer = async () => { term.socket.moving = true }
  await assert.rejects(startZmodem('upload', args, policy), /idle/)
  term.socket.moving = false
  window.store.mcpApproveTransfer = async () => { window.store.tabs = [] }
  await assert.rejects(startZmodem('upload', args, policy), /idle/)
  assert.equal(select.mock.callCount(), 0)
  assert.deepEqual(sent, [])
  assert.ok(!term.zmodemClient.pendingMcpSelection)
})

test('late approvals and failed writes do not leave an automatic selection', async t => {
  const { term, sent } = setup(t)
  const args = { files: ['notes'], tabId: 'one' }
  const policy = { approvedCommand: 'rz', expiresAt: Date.now() + 30000 }
  window.store.mcpApproveTransfer = async () => { policy.expiresAt = 0 }
  await assert.rejects(startZmodem('upload', args, policy), /timed out/)
  assert.deepEqual(sent, [])
  window.store.mcpApproveTransfer = async () => {}
  policy.expiresAt = Date.now() + 30000
  term.batchInput = () => { throw new Error('disconnected') }
  await assert.rejects(startZmodem('upload', args, policy), /disconnected/)
  assert.ok(!term.zmodemClient.pendingMcpSelection)
})
