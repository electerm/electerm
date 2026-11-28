const path = require('node:path')

// The authenticated backend owns SSH creation and control. Main owns the utility
// processes so it can transfer a MessagePort directly between a window and SSH.
function createDesktopSessionHost (backend, env, { app, utilityProcess, MessageChannelMain }) {
  const sessions = new Map()
  const owners = new Map()
  const workerEnv = Object.fromEntries(Object.entries(env)
    .filter(([, value]) => value != null)
    .map(([key, value]) => [key, String(value)]))
  const modulePath = path.join(__dirname, '../server/session-server.js')

  function reply (token, action, payload) {
    if (!backend.connected) return
    try {
      backend.send({ type: 'desktop-session', token, action, ...payload }, err => {
        if (err) shutdown()
      })
    } catch {
      shutdown()
    }
  }

  function stop (token, session) {
    if (session.stopping) return
    session.stopping = true
    try {
      if (session.child.kill()) return // The exit event settles pending control requests.
    } catch {
      // It can already be gone when this window or backend shuts down.
    }
    sessions.delete(token)
    reply(token, 'exit', { code: 1 })
  }

  function start (token, pid, port) {
    if (sessions.has(token)) return
    try {
      if (typeof pid !== 'string' || !pid.length || pid.length > 256 ||
        !Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('Invalid terminal session')
      }
      // Only the id and SFTP listener port come from the backend request. Keep
      // the executable, entry point, cwd and inherited environment main-owned.
      const child = utilityProcess.fork(modulePath, [], {
        cwd: process.cwd(),
        execArgv: [],
        env: { ...workerEnv, type: 'ssh', wsPort: String(port) },
        serviceName: 'Electerm SSH session'
      })
      const session = { child, pid }
      sessions.set(token, session)
      // UtilityProcess emits exit after a fatal V8 error. Let it settle the
      // backend requests without forwarding a diagnostic report to the UI.
      child.once('error', () => {})
      child.on('message', data => reply(token, 'message', { data }))
      child.once('exit', code => {
        if (sessions.get(token) === session) {
          sessions.delete(token)
          reply(token, 'exit', { code })
        }
      })
    } catch (err) {
      reply(token, 'message', { data: { serverInited: false, error: { message: err.message } } })
      reply(token, 'exit', { code: 1 })
    }
  }

  function onMessage (msg) {
    if (msg?.type !== 'desktop-session' || typeof msg.token !== 'string') return
    const { token, action } = msg
    if (action === 'spawn') {
      start(token, msg.pid, msg.port)
      return
    }
    const session = sessions.get(token)
    if (!session || session.stopping) return
    if (action === 'kill') {
      stop(token, session)
    } else if (action === 'message') {
      try {
        session.child.postMessage(msg.data)
      } catch {
        // Exit settles every pending RPC and invalidates the attachment.
        stop(token, session)
      }
    }
  }

  function watchOwner (owner) {
    if (owners.has(owner)) return
    const killSessions = () => {
      for (const [token, session] of sessions) {
        if (session.owner === owner) stop(token, session)
      }
    }
    function destroyed () {
      killSessions()
      owners.delete(owner)
    }
    owner.on('render-process-gone', killSessions)
    owner.once('destroyed', destroyed)
    owners.set(owner, () => {
      owner.removeListener('render-process-gone', killSessions)
      owner.removeListener('destroyed', destroyed)
    })
  }

  let closed = false
  function shutdown () {
    if (closed) return
    closed = true
    backend.removeListener('message', onMessage)
    backend.removeListener('disconnect', shutdown)
    app.removeListener('will-quit', shutdown)
    for (const [token, session] of sessions) stop(token, session)
    sessions.clear()
    for (const removeListeners of owners.values()) removeListeners()
    owners.clear()
  }
  backend.on('message', onMessage)
  backend.once('disconnect', shutdown)
  app.once('will-quit', shutdown)

  return function attach (event, { pid, attachToken, requestId } = {}) {
    const session = sessions.get(attachToken)
    if (!session || session.stopping || pid !== session.pid || (session.owner && session.owner !== event.sender) ||
      typeof requestId !== 'string' || !requestId.length || requestId.length > 256) {
      throw new Error('Terminal session unavailable')
    }
    const { port1, port2 } = new MessageChannelMain()
    try {
      session.child.postMessage({ type: 'attach-terminal-port', pid }, [port1])
      event.senderFrame.postMessage('terminal-port', { requestId }, [port2])
    } catch (err) {
      port1.close()
      port2.close()
      // A renderer which vanished before receiving its first endpoint cannot
      // release this new session. Previously attached sessions have a grace period.
      if (!session.owner) stop(attachToken, session)
      throw err
    }
    session.owner = event.sender
    watchOwner(event.sender)
  }
}

module.exports = { createDesktopSessionHost }
