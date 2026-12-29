const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = { et: { isWin: false, isMac: true } }
global.document = { hidden: true }

function makeSocket () {
  const socket = new EventTarget()
  socket.readyState = 1
  socket.sent = []
  socket.send = data => socket.sent.push(JSON.parse(data))
  socket.reply = data => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }))
  return socket
}

const load = () => import('../../client/components/terminal/startup-local-cwd.js')

test('requests native cwd over the control sender, never types a shell command', async () => {
  const { readStartupLocalCwd } = await load()
  const socket = makeSocket()
  const controls = []
  const pending = readStartupLocalCwd(socket, { send: data => controls.push(JSON.parse(data)) })
  assert.equal(controls[0].action, 'get-local-cwd')
  assert.deepEqual(socket.sent, [], 'control messages must not be broadcast')
  socket.reply({ action: 'local-cwd-response', requestId: controls[0].requestId, cwd: '/Users/jeff/Downloads' })
  assert.equal(await pending, '/Users/jeff/Downloads')
})

test('unrelated or stale responses cannot provide the startup cwd', async () => {
  const { readStartupLocalCwd } = await load()
  const socket = makeSocket()
  const pending = readStartupLocalCwd(socket)
  socket.reply({ action: 'local-cwd', cwd: '/stale' })
  socket.reply({ action: 'local-cwd-response', requestId: 'old-request', cwd: '/stale' })
  socket.reply({ action: 'local-cwd-response', requestId: socket.sent[0].requestId, cwd: '/current' })
  assert.equal(await pending, '/current')
})

test('a failed read or timeout resolves unknown so directory restoration is preserved', async () => {
  const { readStartupLocalCwd } = await load()
  const socket = makeSocket()
  const pending = readStartupLocalCwd(socket)
  socket.reply({ action: 'local-cwd-response', requestId: socket.sent[0].requestId, cwd: '' })
  assert.equal(await pending, '')
  assert.equal(await readStartupLocalCwd(socket, { timeoutMs: 10 }), '')
  assert.equal(await readStartupLocalCwd(socket, { send: () => { throw new Error('closed') } }), '')
})

test('closing a connection releases a pending read immediately', async () => {
  const { readStartupLocalCwd } = await load()
  const socket = makeSocket()
  const pending = readStartupLocalCwd(socket)
  socket.readyState = 3
  socket.dispatchEvent(new Event('close'))
  assert.equal(await pending, '')
  assert.equal(await readStartupLocalCwd(socket), '')
})

test('the native cwd response is control data and never appears in the terminal', async (t) => {
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.js')
  const output = []
  const addon = new AttachAddon({ write: data => output.push(data) }, makeSocket())
  t.after(() => addon.dispose())
  addon.onMsg({
    data: JSON.stringify({
      action: 'local-cwd-response', requestId: 'startup-cwd-1', cwd: '/Users/jeff/Downloads'
    })
  })
  assert.deepEqual(output, [], 'the cwd reply must not be printed onto the prompt')
  assert.equal(addon.hasReceivedInitialData, false, 'a control reply is not shell output')
})

test('invalid cwd response values stay unknown', async () => {
  const { readStartupLocalCwd } = await load()
  for (const cwd of [null, 42, '/tmp/invalid\npath', 'relative/path']) {
    const socket = makeSocket()
    const pending = readStartupLocalCwd(socket)
    socket.reply({ action: 'local-cwd-response', requestId: socket.sent[0].requestId, cwd })
    assert.equal(await pending, '')
  }
})
