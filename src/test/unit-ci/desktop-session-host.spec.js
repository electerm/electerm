const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { setImmediate } = require('node:timers/promises')
const { createDesktopSessionHost } = require('../../app/lib/desktop-session-host')
const { createDesktopSessionProxy } = require('../../app/server/desktop-session-proxy')

// Main and the backend see opposite ends of Node's asynchronous IPC channel.
function fixture (t) {
  const main = new EventEmitter()
  const backend = new EventEmitter()
  const app = new EventEmitter()
  const workers = []
  for (const [self, peer] of [[main, backend], [backend, main]]) {
    self.connected = true
    self.send = (msg, cb) => queueMicrotask(() => {
      if (!self.connected) return cb(new Error('Disconnected'))
      peer.emit('message', msg)
      cb(null)
    })
  }
  const utilityProcess = {
    fork (entry, args, options) {
      const worker = new EventEmitter()
      Object.assign(worker, { entry, options, messages: [] })
      worker.postMessage = (msg, ports) => worker.messages.push({ msg, ports })
      worker.kill = () => {
        worker.killed = true
        queueMicrotask(() => worker.emit('exit', 0))
        return true
      }
      workers.push(worker)
      return worker
    }
  }
  class MessageChannelMain {
    port1 = { close () {} }
    port2 = { close () {} }
  }
  const { attach, release } = createDesktopSessionHost(main, { tokenElecterm: 'desktop', unset: undefined }, {
    app, utilityProcess, MessageChannelMain
  })
  const spawn = createDesktopSessionProxy(backend)
  const disconnect = () => {
    for (const side of [backend, main]) {
      side.connected = false
      side.emit('disconnect')
    }
  }
  t.after(disconnect)
  return { attach, release, spawn, workers, backend, app, disconnect, utilityProcess }
}

function electronWindow () {
  const sender = new EventEmitter()
  const replies = []
  const senderFrame = { postMessage: (...args) => replies.push(args) }
  return { sender, senderFrame, replies }
}

test('backend control messages, including an SSH prompt and reply, go only to the right worker', async t => {
  const { spawn, workers } = fixture(t)
  const first = spawn('one', 'ssh')
  const second = spawn('two', 'ssh')
  await setImmediate()
  assert.notEqual(first.attachToken, second.attachToken)
  const prompt = { type: 'common', data: { id: 'question', action: 'session-interactive' } }
  const received = once(second, 'message')
  workers[1].emit('message', prompt)
  assert.deepEqual(await received, [prompt])
  second.send({ id: 'question', results: ['answer'] })
  await setImmediate()
  assert.deepEqual(workers[0].messages, [])
  assert.deepEqual(workers[1].messages, [{ msg: { id: 'question', results: ['answer'] }, ports: undefined }])
  assert.match(workers[1].entry, /[\\/]server[\\/]session-server\.js$/)
  assert.equal(workers[1].options.env.electermSessionId, 'two')
  assert.equal(workers[1].options.env.type, 'ssh')
  assert.equal(workers[1].options.env.tokenElecterm, 'desktop')
  assert.equal(Object.hasOwn(workers[1].options.env, 'unset'), false)
})

test('a capability binds a session to its first window and supports replacement ports', async t => {
  const { attach, spawn, workers } = fixture(t)
  const proxy = spawn('one', 'ssh')
  const owner = electronWindow()
  const other = electronWindow()
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'first', channel: { route: 'terminals', id: 'one' } }
  await setImmediate()
  assert.throws(() => attach(other, { ...request, attachToken: 'unknown' }), /unavailable/)
  assert.throws(() => attach(other, { ...request, pid: 'two' }), /unavailable/)
  attach(owner, request)
  assert.throws(() => attach(other, request), /unavailable/)
  attach(owner, { ...request, requestId: 'second' })
  assert.deepEqual(owner.replies.map(([name, data]) => [name, data.requestId]), [
    ['session-port', 'first'], ['session-port', 'second']
  ])
  const expected = { type: 'attach-session-port', pid: 'one', route: 'terminals', id: 'one', query: {}, protocols: [] }
  assert.deepEqual(workers[0].messages.map(({ msg }) => msg), [expected, expected])
  assert.notEqual(workers[0].messages[0].ports[0], owner.replies[0][2][0])
  assert.notEqual(owner.replies[0][2][0], owner.replies[1][2][0])

  const exited = once(proxy, 'exit')
  owner.sender.emit('render-process-gone')
  assert.throws(() => attach(owner, request), /unavailable/)
  assert.deepEqual(await exited, [0])
})

test('backend or app shutdown cleans up sessions and owner listeners', async t => {
  for (const reason of ['backend', 'app']) {
    const { attach, spawn, workers, disconnect, app } = fixture(t)
    const proxy = spawn('one', 'ssh')
    spawn('not-yet-attached', 'local')
    const owner = electronWindow()
    const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'req', channel: { route: 'terminals', id: 'one' } }
    await setImmediate()
    attach(owner, request)
    if (reason === 'backend') disconnect()
    else app.emit('will-quit')
    await setImmediate()
    assert.ok(workers.every(worker => worker.killed))
    assert.equal(proxy.connected, false)
    assert.ok(workers.every(worker => worker.listenerCount('message') === 0))
    assert.equal(owner.sender.listenerCount('destroyed'), 0)
    assert.equal(owner.sender.listenerCount('render-process-gone'), 0)
    assert.throws(() => attach(owner, request), /unavailable/)
  }
})

test('a missing exit notification times out after window destruction and drops late worker events', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { spawn, attach, release, workers, backend } = fixture(t)
  const proxy = spawn('one', 'ssh')
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'initial', channel: { route: 'terminals', id: 'one' } }
  const replies = []
  backend.on('message', msg => replies.push(msg))
  await setImmediate()
  const [worker] = workers
  const kill = t.mock.method(worker, 'kill', () => true)
  const owner = electronWindow()
  attach(owner, request)
  owner.sender.emit('destroyed')
  assert.equal(owner.sender.listenerCount('render-process-gone'), 0)
  assert.equal(owner.sender.listenerCount('destroyed'), 0)
  release(owner, request)
  assert.equal(kill.mock.callCount(), 1)
  assert.throws(() => attach(owner, request), /unavailable/)

  t.mock.timers.tick(2999)
  await setImmediate()
  assert.equal(proxy.connected, true)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(proxy.connected, false)
  assert.equal(worker.listenerCount('message'), 0)
  assert.equal(worker.listenerCount('exit'), 0)
  worker.emit('message', 'stale')
  worker.emit('exit', 0)
  await setImmediate()
  assert.deepEqual(replies.map(m => [m.action, m.code]), [['exit', 1]])
})

test('a synchronous exit wins over kill failure and the shutdown timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { spawn, workers, backend } = fixture(t)
  const proxy = spawn('one', 'ssh')
  const replies = []
  backend.on('message', msg => replies.push(msg))
  await setImmediate()
  workers[0].kill = () => {
    workers[0].emit('exit', 42)
    return false
  }
  proxy.kill()
  await setImmediate()
  t.mock.timers.tick(3000)
  await setImmediate()
  assert.deepEqual(replies.map(m => [m.action, m.code]), [['exit', 42]])
})

test('spawn and IPC delivery failures settle the proxy and invalidate its capability', async t => {
  const { attach, spawn, workers, utilityProcess } = fixture(t)
  const proxy = spawn('one', 'ssh')
  await setImmediate()
  const firstExit = once(proxy, 'exit')
  workers[0].postMessage = () => { throw new Error('Worker gone') }
  workers[0].kill = () => { throw new Error('Already dead') }
  proxy.send({ type: 'common', data: {} })
  assert.deepEqual(await firstExit, [1])
  assert.throws(() => attach(electronWindow(), { pid: 'one', attachToken: proxy.attachToken, requestId: 'r' }), /unavailable/)
  utilityProcess.fork = () => { throw new Error('Unable to fork') }
  const failed = spawn('two', 'ssh')
  const [ready, exit] = await Promise.all([once(failed, 'message'), once(failed, 'exit')])
  assert.deepEqual(ready, [{ serverInited: false, error: { message: 'Unable to fork' } }])
  assert.deepEqual(exit, [1])
})

test('routes multiple channels to the owning protocol worker and releases the whole session', async t => {
  const { spawn, attach, release, workers } = fixture(t)
  for (const [type, routes] of [
    ['local', ['terminals']], ['telnet', ['terminals']], ['serial', ['terminals']],
    ['ssh', ['terminals', 'sftp', 'transfer']], ['ftp', ['sftp', 'transfer']],
    ['spice', ['spice', 'spice']], ['rdp', ['rdp']], ['vnc', ['vnc']]
  ]) {
    const pid = type + '-tab'
    const { attachToken } = spawn(pid, type)
    const owner = electronWindow()
    const other = electronWindow()
    await setImmediate()
    const worker = workers.at(-1)
    for (const route of routes) {
      const id = ['sftp', 'transfer'].includes(route) ? 'file-channel' : pid
      attach(owner, { pid, attachToken, requestId: 'open', channel: { route, id } })
    }
    assert.deepEqual(worker.messages.map(({ msg }) => msg.route), routes)
    assert.equal(worker.options.env.type, type)
    assert.throws(() => attach(owner, { pid, attachToken, requestId: 'unknown', channel: { route: 'other', id: pid } }))
    assert.throws(() => release(other, { pid, attachToken }))
    release(owner, { pid, attachToken })
    await setImmediate()
    release(owner, { pid, attachToken })
    assert.ok(worker.killed)
  }
})
