const { before, test } = require('node:test')
const { registerHooks } = require('node:module')
const assert = require('node:assert/strict')

let fileDropMixin, TransferClientBase, XmodemClient
before(async () => {
  global.window = { pre: {}, api: { openDialog: async () => [] } }
  const stubs = {
    '../../common/message': 'export default { warning: m => window.notices.push(m), error: m => window.notices.push(m) }',
    '../../../common/constants.js': 'export const isWin = false',
    '../../common/constants.js': 'export const transferTypeMap = {}',
    '../sftp/file-read.js': 'export const getLocalFileInfo = async path => window.stat(path)',
    '../components/sftp/file-read': 'export const getFolderFromFilePath = () => ({})',
    './constants': 'export const typeMap = {}'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
      return next(name, context)
    }
  })
  try {
    fileDropMixin = (await import('../../client/components/terminal/mixins/term-file-drop.js')).fileDropMixin
    window.stat = () => ({})
    XmodemClient = (await import('../../client/components/terminal/xmodem-client.js')).XmodemClient
    TransferClientBase = (await import('../../client/components/terminal/transfer-client-base.js')).TransferClientBase
  } finally {
    hook.deregister()
  }
})

function terminal (t, behavior = 'inputOnly') {
  const sent = []
  window.notices = []
  const socket = { readyState: 1, removeEventListener () {} }
  const term = {
    ...fileDropMixin,
    props: { config: { dragDropBehavior: behavior }, tab: {} },
    state: {},
    setState (state) { Object.assign(this.state, state) },
    isSsh: () => true,
    isSerial: () => false,
    isLocal: () => false,
    socket,
    attachAddon: { socket, _sendData: input => sent.push(input) },
    sent
  }
  term.zmodemClient = new TransferClientBase(term)
  term.trzszClient = new TransferClientBase(term)
  term.zmodemClient.socket = term.trzszClient.socket = socket
  t.after(() => {
    term.zmodemClient?.destroy()
    term.trzszClient.destroy()
  })
  return term
}

function drop (term, type = 'local', name = 'file') {
  const rows = [{ type, path: '/folder', name }]
  term.onDrop({ dataTransfer: { getData: () => JSON.stringify(rows) } })
}

test('input quotes literal file names for the receiving shell, including desktop files', t => {
  const term = terminal(t)
  drop(term, 'local', '$HOME')
  drop(term, 'remote', '$HOME')
  term.onDrop({ dataTransfer: { getData: () => '', files: [{ path: '/folder/$HOME' }] } })
  assert.deepEqual(term.sent, Array(3).fill("'/folder/$HOME'"))
  term.isLocal = () => true
  term.isSsh = () => false
  term.localShell = 'cmd.exe'
  drop(term, 'remote', 'my file')
  assert.equal(term.sent.at(-1), '"/folder/my file"')
})

test('only the selected protocol and terminal consume a pending drop once', async t => {
  const first = terminal(t, 'rz')
  const other = terminal(t, 'rz')
  drop(first)
  drop(first, 'local', 'second')
  assert.deepEqual(first.sent, ['rz\r'])
  assert.equal(window._apiControlSelectFile, undefined)
  assert.equal(await other.zmodemClient.openFileSelect(), null)
  assert.equal(await first.trzszClient.openFileSelect(), null)
  const selected = await first.zmodemClient.openFileSelect()
  assert.equal(selected[0].path, '/folder/file')
  assert.equal(await first.zmodemClient.openFileSelect(), null)
})

test('pending selections expire, and failed commands clear them immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const term = terminal(t, 'trz')
  drop(term)
  t.mock.timers.tick(31000)
  assert.equal(term.trzszClient.pendingMcpSelection, null)
  term.attachAddon._sendData = () => { throw new Error('offline') }
  drop(term)
  assert.deepEqual(window.notices, ['offline'])
  assert.equal(term.trzszClient.pendingMcpSelection, null)
})

test('remote files cannot upload, even with a stored action or a stale dialog', t => {
  const term = terminal(t, 'rz')
  drop(term, 'remote')
  assert.equal(term.state.dropFileModalVisible, true)
  term.handleDropFileAction('rz')
  assert.ok(!term.zmodemClient.pendingMcpSelection)
  term.zmodemClient = null
  drop(term)
  assert.deepEqual(term.sent, [])
})

test('XMODEM requests a single file while other protocols still allow multiple selections', async t => {
  const term = terminal(t)
  const client = new XmodemClient(term)
  t.after(() => client.destroy())
  const dialog = t.mock.method(window.api, 'openDialog', async () => [])
  await client.initiateSend()
  await client.handleAutoSend()
  await term.zmodemClient.openFileSelect()
  assert.deepEqual(dialog.mock.calls.map(call => call.arguments[0].properties.includes('multiSelections')), [false, false, true])
})

test('XMODEM displays received bytes without a percentage until the final size is known', t => {
  const lines = []
  const client = new XmodemClient({ term: { write: line => lines.push(line) } })
  t.after(() => client.destroy())
  client.savePath = '/tmp'
  client.onFileStart('firmware.bin', null)
  assert.doesNotMatch(lines.at(-1), /100%/)
  client.onProgress({ transferred: 128, speed: 0 })
  client._doWriteProgress()
  assert.match(lines.at(-1), /128 B/)
  assert.doesNotMatch(lines.at(-1), /%|\/0 B/)
  client.onFileComplete('firmware.bin', '/tmp/firmware.bin')
  assert.match(lines.at(-2), /100%.*128 B\/128 B.*\[DONE\]/)
})

test('a missing file cancels the whole batch and releases the client for the next drag', async t => {
  const term = terminal(t)
  const client = new XmodemClient(term)
  term.xmodemClient = client
  client.socket = term.socket
  client.sendToServer = t.mock.fn()
  window.store = { onError: t.mock.fn() }
  window.stat = path => {
    if (path === '/missing') throw new Error('File disappeared')
    return {}
  }
  t.after(() => client.destroy())
  await term.handleDropFileAction('xmodem', [{ path: '/ok' }, { path: '/missing' }])
  assert.equal(window.store.onError.mock.callCount(), 1)
  assert.equal(client.sendToServer.mock.callCount(), 0)
  assert.equal(client.isActive, false)
  await term.handleDropFileAction('xmodem', [{ path: '/ok' }])
  assert.equal(client.sendToServer.mock.calls.at(-1).arguments[0].event, 'send-files')
})

test('desktop Windows paths stay one argument on remote CMD sessions', t => {
  const term = terminal(t)
  for (const path of ['C:\\work folder\\report.txt', 'D:\\100% done', 'D:\\%USERNAME%\\file', 'D:\\$HOME']) {
    term.onDrop({ dataTransfer: { getData: () => '', files: [{ path }] } })
  }
  assert.deepEqual(term.sent, ['"C:\\work folder\\report.txt"', '"D:\\100% done"'])
})

test('connecting, stopped, and replaced sessions do not accept a drop', t => {
  const stopped = terminal(t)
  stopped.attachAddon = null
  drop(stopped)
  const term = terminal(t, 'ask')
  term.socket.readyState = 3
  drop(term)
  assert.ok(!term.state.dropFileModalVisible)
  term.socket.readyState = 1
  drop(term)
  assert.equal(term.state.dropFileModalVisible, true)
  term.socket = term.attachAddon.socket = { readyState: 1 }
  term.handleDropFileAction('inputOnly')
  assert.deepEqual(term.sent, [])
  assert.equal(term.state.dropFileModalVisible, false)
  assert.equal(window.notices.length, 2)
})

test('serial upload releases the client if the connection closes during file selection', async t => {
  const term = terminal(t)
  const client = new XmodemClient(term)
  term.xmodemClient = client
  client.socket = term.socket
  client.openFileSelect = async () => {
    term.socket.readyState = 3
    return null
  }
  t.after(() => client.destroy())
  await term.handleDropFileAction('xmodem', [{ path: '/ok' }])
  assert.equal(client.isActive, false)
  assert.equal(client.pendingMcpSelection, null)
  assert.equal(window.notices.length, 1)
})
