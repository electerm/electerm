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
  const attach = createDesktopSessionHost(main, { tokenElecterm: 'desktop', unset: undefined }, {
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
  return { attach, spawn, workers, app, disconnect, utilityProcess }
}

function electronWindow () {
  const sender = new EventEmitter()
  const replies = []
  const senderFrame = { postMessage: (...args) => replies.push(args) }
  return { sender, senderFrame, replies }
}

test('backend control messages, including an SSH prompt and reply, go only to the right worker', async t => {
  const { spawn, workers } = fixture(t)
  const first = spawn('one', 35501)
  const second = spawn('two', 35502)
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
  assert.equal(workers[1].options.env.wsPort, '35502')
  assert.equal(workers[1].options.env.tokenElecterm, 'desktop')
  assert.equal(Object.hasOwn(workers[1].options.env, 'unset'), false)
})

test('a capability binds a session to its first window and supports replacement ports', async t => {
  const { attach, spawn, workers } = fixture(t)
  const proxy = spawn('one', 35501)
  const owner = electronWindow()
  const other = electronWindow()
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'first' }
  await setImmediate()
  assert.throws(() => attach(other, { ...request, attachToken: 'unknown' }), /unavailable/)
  assert.throws(() => attach(other, { ...request, pid: 'two' }), /unavailable/)
  attach(owner, request)
  assert.throws(() => attach(other, request), /unavailable/)
  attach(owner, { ...request, requestId: 'second' })
  assert.deepEqual(owner.replies.map(([name, data]) => [name, data.requestId]), [
    ['terminal-port', 'first'], ['terminal-port', 'second']
  ])
  assert.deepEqual(workers[0].messages.map(({ msg }) => msg), [
    { type: 'attach-terminal-port', pid: 'one' }, { type: 'attach-terminal-port', pid: 'one' }
  ])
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
    const proxy = spawn('one', 35501)
    spawn('not-yet-attached', 35502)
    const owner = electronWindow()
    const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'req' }
    await setImmediate()
    attach(owner, request)
    if (reason === 'backend') disconnect()
    else app.emit('will-quit')
    assert.ok(workers.every(worker => worker.killed))
    assert.equal(owner.sender.listenerCount('destroyed'), 0)
    assert.equal(owner.sender.listenerCount('render-process-gone'), 0)
    assert.throws(() => attach(owner, request), /unavailable/)
  }
})

test('spawn and IPC delivery failures settle the proxy and invalidate its capability', async t => {
  const { attach, spawn, workers, utilityProcess } = fixture(t)
  const proxy = spawn('one', 35501)
  await setImmediate()
  const firstExit = once(proxy, 'exit')
  workers[0].postMessage = () => { throw new Error('Worker gone') }
  workers[0].kill = () => { throw new Error('Already dead') }
  proxy.send({ type: 'common', data: {} })
  assert.deepEqual(await firstExit, [1])
  assert.throws(() => attach(electronWindow(), { pid: 'one', attachToken: proxy.attachToken, requestId: 'r' }), /unavailable/)
  utilityProcess.fork = () => { throw new Error('Unable to fork') }
  const failed = spawn('two', 35502)
  const [ready, exit] = await Promise.all([once(failed, 'message'), once(failed, 'exit')])
  assert.deepEqual(ready, [{ serverInited: false, error: { message: 'Unable to fork' } }])
  assert.deepEqual(exit, [1])
})
