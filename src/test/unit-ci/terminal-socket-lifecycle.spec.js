const { test } = require('node:test')
const assert = require('node:assert/strict')
const { bindTerminalSocket, installSocketSender, listenForSessionStatus } = require('../../client/components/terminal/terminal-socket-events.ts')
const { scheduleReconnect, cancelReconnect } = require('../../client/components/terminal/terminal-reconnect.ts')
const { markNeedsInteractiveInput, clearNeedsInteractiveInput } = require('../../client/components/terminal/interactive-prompt-state.ts')
const { releaseUnusedSession } = require('../../client/components/terminal/terminal-transport.ts')

test('input held for the next prompt broadcasts once, independently of control replies', () => {
  const sent = []
  const socket = {
    send (data) {
      assert.equal(this, socket)
      sent.push(data)
      return data !== 'rejected'
    }
  }
  let replay
  const pane = {
    socket,
    attachAddon: {
      holdInterruptInput (data, send) {
        if (data !== 'held') return false
        replay = () => send(data)
        return true
      }
    },
    invalidateImagePaste: () => sent.push('invalidate'),
    broadcastSocketData: data => sent.push('broadcast ' + data)
  }
  installSocketSender(pane)
  socket.send('held')
  pane.sendControl('control')
  replay()
  socket.send('rejected')
  pane.attachAddon._pendingWrite = true
  socket.send('\x1b[1;2R')
  pane.attachAddon._pendingWrite = null
  socket.send('\x1b[1;2R')
  assert.deepEqual(sent, [
    'invalidate', 'broadcast held', 'control', 'held', 'rejected',
    '\x1b[1;2R', '\x1b[1;2R', 'broadcast \x1b[1;2R'
  ])
})

test('session status accepts live cwd changes and normalizes the exit report before close', () => {
  const socket = new EventTarget()
  const updates = []
  const pane = { socket, supportsLocalCwd: true, props: { sftpPathFollowSsh: true }, setCwd: cwd => updates.push(cwd) }
  listenForSessionStatus(pane, socket)
  const receive = data => socket.dispatchEvent(new MessageEvent('message', { data }))
  receive('ordinary output')
  receive('{"action":"local-cwd","cwd":"invalid"}')
  receive('{"action":"local-cwd","cwd":"/new"}')
  receive('{"action":"session-exit","known":true,"code":0}')
  pane.socket = {}
  receive('{"action":"local-cwd","cwd":"/stale"}')
  receive('{"action":"session-exit","known":true,"code":1}')
  assert.deepEqual(updates, ['/new'])
  assert.deepEqual(pane.sessionExit, { known: true, code: 0, signal: null })
})

test('a numeric PTY signal keeps a tab open even with exit code zero', () => {
  const { decideSessionEnd } = require('../../client/components/terminal/session-end.ts')
  const socket = new EventTarget()
  const pane = { socket }
  listenForSessionStatus(pane, socket)
  socket.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ action: 'session-exit', known: true, code: 0, signal: 9 })
  }))
  assert.equal(pane.sessionExit.signal, 9)
  assert.deepEqual(decideSessionEnd({ exitStatus: pane.sessionExit }), { close: false, reason: 'signalled' })
})

test('a socket replaced during lazy addon loading never starts its queue', async () => {
  const socket = { readyState: WebSocket.OPEN }
  const pane = {
    initSocketEvents () {},
    trackSessionStatus () {},
    initAttachAddon: async () => {},
    startupQueue: { runInitScript: assert.fail },
    handleError: assert.fail
  }
  bindTerminalSocket(pane, {}, socket, { tab: {} })
  const opened = socket.onopen()
  pane.socket = {}
  await opened
})

test('a moved pane restores input before triggers and waits for the state commit to focus', async t => {
  global.window = { store: {} }
  t.after(() => { delete global.window })
  const events = []
  const socket = Object.assign(new EventTarget(), { readyState: WebSocket.OPEN, send () {} })
  const term = { focus: () => events.push('focus') }
  let commit
  const pane = {
    props: { sftpPathFollowSsh: true },
    supportsLocalCwd: true,
    resumingMove: true,
    isActiveTerminal: () => true,
    initSocketEvents: () => installSocketSender(pane),
    trackSessionStatus: socket => listenForSessionStatus(pane, socket),
    initAttachAddon: async () => events.push('attach'),
    setLocalCwdFollow: enabled => events.push(['follow', enabled]),
    attachAddon: {
      restoreMoveInputState: input => events.push(input),
      flushMoveReports: () => events.push('flush')
    },
    triggerManager: { engine: { resumeMove: triggers => events.push(triggers || 'resume') } },
    setKeepalive: () => events.push('keepalive'),
    setStatus: status => events.push(status),
    setState (state, cb) {
      events.push(state)
      commit = cb
    }
  }
  bindTerminalSocket(pane, term, socket, {
    desktop: true, tab: { keepaliveEnabled: true }, moved: true, input: 'input', triggers: 'triggers'
  })
  await socket.onopen()
  assert.equal(pane.resumingMove, false)
  assert.deepEqual(events, ['attach', ['follow', true], 'input', 'triggers', 'keepalive', 'success', { loading: false }])
  commit()
  socket.dispatchEvent(new Event('reattaching'))
  pane.props.sftpPathFollowSsh = false
  socket.dispatchEvent(new Event('reattached'))
  assert.deepEqual(events.slice(7), ['focus', { reattaching: true }, { reattaching: false }, 'flush', 'resume', ['follow', false]])
})

test('reconnect replaces prior timers and checks for a late interactive prompt before reloading', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const tab = { id: 'test', autoReConnect: 2 }
  const reloads = []
  const pane = {
    props: { tab, config: { autoReconnectTerminal: true }, reloadTab: next => reloads.push(next) },
    timers: {},
    setState: state => { pane.countdown = state.reconnectCountdown }
  }
  scheduleReconnect(pane)
  assert.equal(pane.countdown, 3)
  t.mock.timers.tick(1000)
  assert.equal(pane.countdown, 2)
  scheduleReconnect(pane)
  t.mock.timers.tick(2000)
  assert.deepEqual(reloads, [])
  markNeedsInteractiveInput(tab.id)
  t.after(() => clearNeedsInteractiveInput(tab.id))
  t.mock.timers.tick(1000)
  assert.equal(pane.countdown, null)
  assert.deepEqual(reloads, [])
  clearNeedsInteractiveInput(tab.id)
  scheduleReconnect(pane)
  cancelReconnect(pane)
  t.mock.timers.tick(3000)
  assert.equal(pane.countdown, null)
  assert.deepEqual(reloads, [])
  scheduleReconnect(pane)
  t.mock.timers.tick(3000)
  assert.deepEqual(reloads, [{ id: 'test', autoReConnect: 3 }])
  assert.equal(tab.autoReConnect, 2)
})

test('a session created after unmount releases a desktop ticket or closes the web socket on open', t => {
  const releaseSession = t.mock.fn(async () => {})
  const session = { attachToken: 'ticket', port: 42 }
  releaseUnusedSession(session, { releaseSession }, assert.fail)
  assert.deepEqual(releaseSession.mock.calls[0].arguments, [session])
  const socket = { close: t.mock.fn() }
  t.mock.method(globalThis, 'WebSocket', function (url) {
    assert.equal(url, 'ws://localhost:42')
    return socket
  })
  releaseUnusedSession({ port: 42 }, {}, port => 'ws://localhost:' + port)
  assert.equal(socket.close.mock.callCount(), 0)
  socket.onopen()
  assert.equal(socket.close.mock.callCount(), 1)
})
