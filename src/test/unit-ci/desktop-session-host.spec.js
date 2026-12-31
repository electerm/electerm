const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { setImmediate } = require('node:timers/promises')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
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
      Object.assign(worker, { entry, options, messages: [], pid: 100 + workers.length })
      worker.postMessage = (msg, ports) => worker.messages.push({ msg, ports })
      worker.kill = () => {
        if (worker.pid === undefined) return false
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
  const documents = createDesktopDocuments(main)
  const owner = electronWindow()
  t.after(() => documents.close())
  const host = createDesktopSessionHost(main, { tokenElecterm: 'desktop', unset: undefined }, {
    app, utilityProcess, MessageChannelMain, documents
  })
  const spawnForDocument = createDesktopSessionProxy(backend)
  const spawn = (pid, type, event = owner) => spawnForDocument(pid, type, documents.current(event.sender))
  const disconnect = () => {
    for (const side of [backend, main]) {
      side.connected = false
      side.emit('disconnect')
    }
  }
  t.after(disconnect)
  return { ...host, spawn, spawnForDocument, documents, owner, workers, backend, app, disconnect, utilityProcess }
}

function electronWindow () {
  const sender = new EventEmitter()
  const replies = []
  const senderFrame = { postMessage: (...args) => replies.push(args) }
  sender.mainFrame = senderFrame
  return { sender, senderFrame, replies }
}

test('macOS desktop worker waits for the local PTY exit callback on shutdown', () => {
  const { spawnSync } = require('node:child_process')
  const { join } = require('node:path')
  const child = spawnSync(process.execPath, ['-e', `
    const { EventEmitter } = require('node:events')
    const port = process.parentPort = new EventEmitter()
    const term = Object.assign(new EventEmitter(), { isLocal: true, pid: 'tab', initOptions: {} })
    term.kill = () => {
      require('./global-state').removeSession(term.pid)
      setImmediate(() => {
        console.log('PTY exited')
        term.emit('exit', 0)
      })
    }
    require('./session-api').createTerm = async () => {
      require('./global-state').setSession(term.pid, term)
      return term.pid
    }
    port.postMessage = message => {
      if (message.data === term.pid) port.emit('message', { data: { type: 'stop-session' } })
    }
    require('./session-server')
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    port.emit('message', { data: { type: 'common', data: { action: 'create-terminal', body: {} } } })
  `], {
    cwd: join(__dirname, '../../app/server'),
    env: { ...process.env, NODE_ENV: 'development', type: 'local' },
    encoding: 'utf8',
    timeout: 10000
  })
  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stdout, /PTY exited/)
})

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

test('a capability belongs to the creating document and supports replacement ports', async t => {
  const { attach, spawn, workers, owner } = fixture(t)
  const proxy = spawn('one', 'ssh')
  const other = electronWindow()
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'first', channel: { route: 'terminals', id: 'one' } }
  await setImmediate()
  assert.throws(() => attach(other, { ...request, attachToken: 'unknown' }), /unavailable/)
  assert.throws(() => attach(other, { ...request, pid: 'two' }), /unavailable/)
  assert.throws(() => attach(other, request), /unavailable/)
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

test('only authorized documents can transfer a live terminal attachment', async t => {
  const { spawn, workers, attach, release, transfer, terminalOwner, owner, documents } = fixture(t)
  const other = electronWindow()
  const from = documents.current(owner.sender)
  const to = documents.current(other.sender)
  const proxy = spawn('one', 'local')
  const graphics = spawn('desktop', 'vnc')
  const files = spawn('files', 'ssh')
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'req', channel: { route: 'terminals', id: 'one' } }
  await setImmediate()
  attach(owner, request)
  documents.authorize(to)
  assert.equal(terminalOwner('one'), undefined)
  assert.equal(transfer(from, to, request), false)
  documents.authorize(from)
  assert.equal(terminalOwner('one'), owner.sender)
  assert.equal(terminalOwner('desktop'), undefined)
  assert.equal(transfer(from, 'missing', request), false)
  assert.equal(transfer(from, from, request), false)
  assert.equal(transfer(to, from, request), false)
  assert.equal(transfer(from, to, { ...request, pid: 'forged' }), false)
  assert.equal(transfer(from, to, { ...request, attachToken: 'unknown' }), false)
  assert.equal(transfer(from, to, { ...request, ftpId: 'files' }), false)
  assert.equal(transfer(from, to, { pid: 'desktop', attachToken: graphics.attachToken }), false)
  assert.throws(() => attach(other, request), /unavailable/)
  assert.equal(transfer(from, to, request), true)
  assert.equal(terminalOwner('one'), other.sender)
  assert.equal(transfer(from, to, request), false)
  assert.throws(() => attach(owner, request), /unavailable/)
  assert.throws(() => release(owner, request), /unavailable/)
  // SFTP-only SSH sessions can still be waiting for the first file channel.
  assert.equal(transfer(from, to, { pid: 'files', attachToken: files.attachToken }), true)
  owner.sender.emit('destroyed')
  await setImmediate()
  assert.deepEqual(workers.map(w => !!w.killed), [false, true, false])
  assert.equal(proxy.sessionOwners.get('one'), to)
  attach(other, request)
  attach(other, { pid: 'files', attachToken: files.attachToken, requestId: 'file', channel: { route: 'sftp', id: 'files' } })
  release(other, request)
  const third = documents.current(electronWindow().sender)
  documents.authorize(third)
  assert.equal(transfer(to, third, request), false)
  assert.equal(terminalOwner('one'), undefined)
  assert.ok(workers[0].killed)
})

test('an FTP move hands the same worker to the authorized destination before the source closes', async t => {
  const { spawn, workers, attach, release, transfer, terminalOwner, owner, documents } = fixture(t)
  const other = electronWindow()
  const from = documents.current(owner.sender)
  const to = documents.current(other.sender)
  const proxy = spawn('ftp-tab', 'ftp')
  const endpoint = { pid: 'ftp-tab', attachToken: proxy.attachToken, ftpId: 'files' }
  const request = { ...endpoint, requestId: 'open', channel: { route: 'sftp', id: 'files' } }
  await setImmediate()
  const [worker] = workers
  attach(owner, request)
  documents.authorize(from)
  assert.equal(transfer(from, to, endpoint), false)
  documents.authorize(to)
  assert.equal(terminalOwner(endpoint.pid), undefined)
  assert.throws(() => attach(other, request), /unavailable/)
  assert.equal(transfer(from, to, endpoint), true)
  assert.equal(transfer(from, to, endpoint), false)
  assert.equal(transfer(to, from, endpoint), false)
  assert.throws(() => attach(owner, request), /unavailable/)
  assert.throws(() => release(owner, endpoint), /unavailable/)
  owner.sender.emit('destroyed')
  await setImmediate()
  assert.equal(proxy.sessionOwners.get(endpoint.pid), to)
  assert.equal(terminalOwner(endpoint.pid), undefined)
  attach(other, request)
  assert.deepEqual(worker.messages.map(({ msg }) => msg.type), ['attach-session-port', 'detach-ftp', 'attach-session-port'])
  assert.ok(!worker.killed)
  release(other, endpoint)
  assert.equal(worker.messages.at(-1).msg.type, 'stop-session')
  const third = documents.current(electronWindow().sender)
  documents.authorize(third)
  assert.equal(transfer(to, third, endpoint), false)
})

test('an FTP move rejects unattached or replaced file clients and retains ownership if detach fails', async t => {
  const { spawn, workers, attach, transfer, owner, documents } = fixture(t)
  const other = electronWindow()
  const from = documents.current(owner.sender)
  const to = documents.current(other.sender)
  documents.authorize(from)
  documents.authorize(to)
  const proxy = spawn('ftp-tab', 'ftp')
  const endpoint = { pid: 'ftp-tab', attachToken: proxy.attachToken }
  const request = { ...endpoint, requestId: 'open', channel: { route: 'sftp', id: 'files' } }
  const initial = { ...endpoint, ftpId: 'files' }
  await setImmediate()
  const [worker] = workers
  assert.equal(transfer(from, to, initial), false)
  attach(owner, request)
  assert.equal(transfer(from, to, endpoint), false)
  attach(owner, { ...request, channel: { route: 'sftp', id: 'replacement' } })
  assert.equal(transfer(from, to, initial), false)
  assert.equal(worker.messages.length, 2)
  const current = { ...endpoint, ftpId: 'replacement' }
  const fail = t.mock.method(worker, 'postMessage', () => { throw new Error('Port closed') })
  assert.equal(transfer(from, to, current), false)
  fail.mock.restore()
  await setImmediate()
  assert.equal(proxy.sessionOwners.get(endpoint.pid), from)
  assert.throws(() => attach(other, request), /unavailable/)
  assert.equal(transfer(from, to, current), true)
})

test('SSH tabs share a worker with separate document-owned attachment tokens', async t => {
  const { spawn, workers, attach, release, owner, documents } = fixture(t)
  const original = spawn('first', 'ssh')
  await setImmediate()
  const [worker] = workers
  worker.emit('message', { type: 'ssh-shell-added', pid: 'next', token: 'second-token', documentId: documents.current(owner.sender) })
  const request = { pid: 'next', attachToken: 'second-token', requestId: 'req', channel: { route: 'terminals', id: 'next' } }
  assert.throws(() => attach(owner, { ...request, attachToken: original.attachToken }), /unavailable/)
  assert.throws(() => attach(electronWindow(), request), /unavailable/)
  release(owner, { pid: 'first', attachToken: original.attachToken })
  assert.deepEqual(worker.messages.at(-1).msg, { type: 'release-ssh-shell', pid: 'first' })
  assert.ok(!worker.killed)
  attach(owner, request)
  assert.equal(worker.messages.at(-1).msg.pid, 'next')
  worker.emit('message', { type: 'ssh-shell-closed', pid: 'next' })
  assert.throws(() => attach(owner, request), /unavailable/)
})

test('revoking a document releases only its own shared SSH shells after a move', async t => {
  const { spawn, workers, attach, transfer, owner, documents } = fixture(t)
  const other = electronWindow()
  const from = documents.current(owner.sender)
  const to = documents.current(other.sender)
  documents.authorize(from)
  documents.authorize(to)
  const proxy = spawn('first', 'ssh')
  await setImmediate()
  const [worker] = workers
  const shell = (pid, documentId) => {
    const attachToken = pid + '-token'
    worker.emit('message', { type: 'ssh-shell-added', pid, token: attachToken, documentId })
    return { pid, attachToken, requestId: pid, channel: { route: 'terminals', id: pid } }
  }
  const second = shell('second', from)
  const third = shell('third', from)
  attach(owner, second)
  assert.equal(transfer(from, to, second), true)
  const fourth = shell('fourth', to)
  assert.throws(() => attach(other, third), /unavailable/)
  owner.sender.emit('did-navigate')
  await setImmediate()
  assert.deepEqual(worker.messages.slice(1).map(({ msg }) => msg), [
    { type: 'release-ssh-shell', pid: 'first' },
    { type: 'release-ssh-shell', pid: 'third' }
  ])
  assert.ok(!worker.killed)
  assert.equal(proxy.sessionOwners.get('second'), to)
  assert.equal(proxy.sessionOwners.get('fourth'), to)
  attach(other, second)
  attach(other, fourth)
  const late = shell('late', from)
  assert.equal(worker.messages.at(-1).msg.type, 'release-ssh-shell')
  assert.throws(() => attach(other, late), /unavailable/)
  other.sender.emit('destroyed')
  assert.ok(worker.killed)
})

test('document replacement releases attached and pending workers and rejects stale spawn requests', async t => {
  const { attach, spawn, spawnForDocument, documents, owner, workers } = fixture(t)
  const oldId = documents.current(owner.sender)
  const active = spawn('attached', 'local')
  spawn('pending', 'serial')
  const other = electronWindow()
  spawn('other', 'ssh', other)
  await setImmediate()
  const request = { pid: 'attached', attachToken: active.attachToken, requestId: 'first', channel: { route: 'terminals', id: 'attached' } }
  attach(owner, request)
  owner.sender.emit('did-navigate-in-page', {}, 'http://localhost/#settings', true)
  owner.sender.emit('did-frame-navigate', {}, 'http://localhost/child', 200, 'OK', false)
  owner.sender.emit('did-start-navigation', {}, 'http://localhost/', false, true)
  assert.ok(workers.every(worker => !worker.killed))

  owner.sender.emit('did-navigate', {}, 'http://localhost/', 200, 'OK')
  assert.ok(workers[0].killed && workers[1].killed)
  assert.ok(!workers[2].killed)
  assert.deepEqual(workers.map(w => w.messages.some(m => m.msg.type === 'stop-session')), [true, true, false])
  assert.throws(() => attach(owner, request), /unavailable/)
  const late = spawnForDocument('late', 'ssh', oldId)
  const [ready, exit] = await Promise.all([once(late, 'message'), once(late, 'exit')])
  assert.equal(ready[0].serverInited, false)
  assert.deepEqual(exit, [1])
  assert.equal(workers.length, 3)

  const replacement = spawn('attached', 'local')
  await setImmediate()
  attach(owner, { ...request, attachToken: replacement.attachToken })
  assert.notEqual(documents.current(owner.sender), oldId)
})

test('shutdown broadcasts before reaping, including workers already stopping', async t => {
  const { release, spawn, workers, app, owner } = fixture(t)
  const pending = spawn('stopping', 'local')
  spawn('closed-port', 'local')
  spawn('active', 'local')
  await setImmediate()
  const pendingKill = t.mock.method(workers[0], 'kill', () => true)
  release(owner, { pid: 'stopping', attachToken: pending.attachToken })
  workers[1].postMessage = () => { throw new Error('Port closed') }
  let messagesAtFirstKill
  const firstKill = workers[1].kill
  workers[1].kill = () => {
    messagesAtFirstKill = workers.map(w => w.messages.map(m => m.msg.type))
    return firstKill()
  }
  app.emit('will-quit')
  assert.deepEqual(messagesAtFirstKill, [['stop-session'], [], ['stop-session']])
  assert.equal(pendingKill.mock.callCount(), 1)
  assert.ok(workers[1].killed && workers[2].killed)
})

test('backend or app shutdown cleans up sessions and the document revocation listener', async t => {
  for (const reason of ['backend', 'app']) {
    const { attach, spawn, workers, disconnect, app, owner, documents } = fixture(t)
    const proxy = spawn('one', 'ssh')
    spawn('not-yet-attached', 'local')
    const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'req', channel: { route: 'terminals', id: 'one' } }
    await setImmediate()
    attach(owner, request)
    if (reason === 'backend') disconnect()
    else app.emit('will-quit')
    await setImmediate()
    assert.ok(workers.every(worker => worker.killed))
    assert.equal(proxy.connected, false)
    assert.ok(workers.every(worker => worker.listenerCount('message') === 0))
    assert.equal(documents.listenerCount('revoke'), 0)
    assert.throws(() => attach(owner, request), /unavailable/)
  }
})

test('a missing exit notification times out after window destruction and drops late worker events', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { spawn, attach, release, workers, backend, owner } = fixture(t)
  const proxy = spawn('one', 'ssh')
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'initial', channel: { route: 'terminals', id: 'one' } }
  const replies = []
  backend.on('message', msg => replies.push(msg))
  await setImmediate()
  const [worker] = workers
  const kill = t.mock.method(worker, 'kill', () => true)
  attach(owner, request)
  release(owner, request)
  owner.sender.emit('destroyed')
  assert.equal(owner.sender.listenerCount('render-process-gone'), 0)
  assert.equal(owner.sender.listenerCount('destroyed'), 0)
  assert.throws(() => release(owner, request), /unavailable/)
  assert.equal(kill.mock.callCount(), 1)
  worker.emit('message', 'stopping')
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

test('a file worker that ignores graceful shutdown is still reaped', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { spawn, attach, release, workers, owner } = fixture(t)
  const proxy = spawn('one', 'ftp')
  const request = { pid: 'one', attachToken: proxy.attachToken, requestId: 'open', channel: { route: 'sftp', id: 'files' } }
  await setImmediate()
  attach(owner, request)
  release(owner, request)
  assert.throws(() => attach(owner, request), /unavailable/)
  t.mock.timers.tick(5000)
  assert.ok(!workers[0].killed)
  t.mock.timers.tick(1000)
  await setImmediate()
  assert.ok(workers[0].killed)
  assert.equal(proxy.connected, false)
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

test('a document revoked before spawn stops its worker once a PID exists', async t => {
  const { spawn, owner, workers } = fixture(t)
  const proxy = spawn('one', 'ssh')
  await setImmediate()
  const [worker] = workers
  worker.pid = undefined
  owner.sender.emit('did-navigate')
  await setImmediate()
  assert.equal(proxy.connected, true)
  const exited = once(proxy, 'exit')
  worker.pid = 101
  worker.emit('spawn')
  assert.ok(worker.killed)
  assert.deepEqual(await exited, [0])
  assert.equal(worker.listenerCount('spawn'), 0)
  assert.equal(worker.listenerCount('exit'), 0)
})

test('a pending stop follows its worker past timeout or host shutdown', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const reason of ['timeout', 'shutdown']) {
    const { spawn, documents, owner, workers, backend, app } = fixture(t)
    const proxy = spawn('one', 'ssh')
    await setImmediate()
    const [worker] = workers
    worker.pid = undefined
    const exited = once(proxy, 'exit')
    const replies = []
    backend.on('message', msg => replies.push(msg.action))
    owner.sender.emit('did-navigate')
    if (reason === 'shutdown') app.emit('will-quit')
    else t.mock.timers.tick(3000)
    assert.deepEqual(await exited, [1])
    if (reason === 'timeout') {
      // The token can be reused after its deadline. A late spawn from the
      // retired worker must only signal that original process.
      backend.send({
        type: 'desktop-session',
        action: 'spawn',
        token: proxy.attachToken,
        pid: 'replacement',
        sessionType: 'ssh',
        documentId: documents.current(owner.sender)
      }, () => {})
      await setImmediate()
      assert.equal(workers.length, 2)
    }
    worker.pid = 102
    const kill = t.mock.method(worker, 'kill')
    worker.emit('spawn')
    worker.emit('spawn')
    worker.emit('message', { serverInited: true })
    await setImmediate()
    assert.equal(kill.mock.callCount(), 1)
    assert.ok(worker.killed)
    assert.ok(!workers[1]?.killed)
    assert.deepEqual(replies, ['exit'])
    assert.equal(worker.listenerCount('spawn'), 0)
    assert.equal(worker.listenerCount('exit'), 0)
  }
})

test('exiting before spawn removes a pending stop', async t => {
  const { spawn, workers, owner } = fixture(t)
  const proxy = spawn('one', 'ssh')
  await setImmediate()
  const [worker] = workers
  worker.pid = undefined
  const exited = once(proxy, 'exit')
  owner.sender.emit('did-navigate')
  worker.emit('exit', 23)
  assert.deepEqual(await exited, [23])
  assert.equal(worker.listenerCount('spawn'), 0)
  assert.equal(worker.listenerCount('exit'), 0)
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
    const owner = electronWindow()
    const { attachToken } = spawn(pid, type, owner)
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
    if (routes.includes('sftp')) {
      assert.equal(worker.messages.at(-1).msg.type, 'stop-session')
      assert.ok(!worker.killed)
      worker.emit('exit', 0)
    } else {
      assert.ok(worker.killed)
    }
  }
})
