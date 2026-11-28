const path = require('node:path')

// Electron follows a fatal utility-process error with an exit event. Keep
// the error listener independent of the session, even after a stop times out.
function ignoreWorkerError () {}

// Each tab owns a utility process. Some protocols open several simultaneous
// channels, such as SFTP transfers and SPICE display, cursor, and inputs.
const sessionRoutes = new Map([
  ['ssh', ['terminals', 'sftp', 'transfer']],
  ['telnet', ['terminals']],
  ['local', ['terminals']],
  ['serial', ['terminals']],
  ['ftp', ['sftp', 'transfer']],
  ['vnc', ['vnc']],
  ['rdp', ['rdp']],
  ['spice', ['spice']]
])

function validId (id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 256
}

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

  function stop (session) {
    if (session.stopTimer) return
    // Electron handles OS process reaping. Bound how long the backend waits
    // for an exit notification after a tab or window has released its worker.
    session.stopTimer = setTimeout(session.finish, 3000, 1)
    session.stopTimer.unref()
    try {
      if (session.child.kill()) return
    } catch {
      // It can already be gone when this window or backend shuts down.
    }
    session.finish(1)
  }

  function start (token, pid, sessionType) {
    if (sessions.has(token)) return
    try {
      if (!validId(pid) || !sessionRoutes.has(sessionType)) {
        throw new Error('Invalid desktop session')
      }
      // Only the session type and id come from the backend request. Keep
      // the executable, entry point, cwd and inherited environment main-owned.
      const child = utilityProcess.fork(modulePath, [], {
        cwd: process.cwd(),
        execArgv: [],
        env: { ...workerEnv, type: sessionType, electermSessionId: pid },
        serviceName: `Electerm ${sessionType} session`
      })
      const onMessage = data => reply(token, 'message', { data })
      function finish (code) {
        if (sessions.get(token) !== session) return
        sessions.delete(token)
        clearTimeout(session.stopTimer)
        child.removeListener('message', onMessage)
        child.removeListener('exit', finish)
        reply(token, 'exit', { code })
      }
      const session = { child, pid, sessionType, finish }
      sessions.set(token, session)
      child.once('error', ignoreWorkerError)
      child.on('message', onMessage)
      child.once('exit', finish)
    } catch (err) {
      reply(token, 'message', { data: { serverInited: false, error: { message: err.message } } })
      reply(token, 'exit', { code: 1 })
    }
  }

  function onMessage (msg) {
    if (msg?.type !== 'desktop-session' || typeof msg.token !== 'string') return
    const { token, action } = msg
    if (action === 'spawn') {
      start(token, msg.pid, msg.sessionType)
      return
    }
    const session = sessions.get(token)
    if (!session || session.stopTimer) return
    if (action === 'kill') {
      stop(session)
    } else if (action === 'message') {
      try {
        session.child.postMessage(msg.data)
      } catch {
        // Exit settles every pending RPC and invalidates the attachment.
        stop(session)
      }
    }
  }

  function watchOwner (owner) {
    if (owners.has(owner)) return
    const killSessions = () => {
      for (const session of sessions.values()) {
        if (session.owner === owner) stop(session)
      }
    }
    function destroyed () {
      killSessions()
      removeListeners()
    }
    owner.on('render-process-gone', killSessions)
    owner.once('destroyed', destroyed)
    function removeListeners () {
      owner.removeListener('render-process-gone', killSessions)
      owner.removeListener('destroyed', destroyed)
      owners.delete(owner)
    }
    owners.set(owner, removeListeners)
  }

  let closed = false
  function shutdown () {
    if (closed) return
    closed = true
    backend.removeListener('message', onMessage)
    backend.removeListener('disconnect', shutdown)
    app.removeListener('will-quit', shutdown)
    for (const session of sessions.values()) {
      stop(session)
      session.finish(1)
    }
    for (const removeListeners of owners.values()) removeListeners()
  }
  backend.on('message', onMessage)
  backend.once('disconnect', shutdown)
  app.once('will-quit', shutdown)

  function ownedSession (event, pid, token) {
    const session = sessions.get(token)
    if (session && (pid !== session.pid || (session.owner && session.owner !== event.sender))) {
      throw new Error('Desktop session unavailable')
    }
    return session
  }

  function release (event, { pid, attachToken }) {
    const session = ownedSession(event, pid, attachToken)
    if (session) stop(session)
  }

  function attach (event, { pid, attachToken, requestId, channel } = {}) {
    const session = ownedSession(event, pid, attachToken)
    if (!session || session.stopTimer || !validId(requestId) ||
        !sessionRoutes.get(session.sessionType).includes(channel?.route) || !validId(channel.id)) {
      throw new Error('Desktop session unavailable')
    }
    const { route, id, query = {}, protocols = [] } = channel
    if (route !== 'sftp' && route !== 'transfer' && id !== pid) {
      throw new Error('Invalid session channel id')
    }
    const { port1, port2 } = new MessageChannelMain()
    try {
      session.child.postMessage({ type: 'attach-session-port', pid, route, id, query, protocols }, [port1])
      event.senderFrame.postMessage('session-port', { requestId }, [port2])
    } catch (err) {
      port1.close()
      port2.close()
      // A renderer which vanished before receiving its first endpoint cannot
      // release this new session. Previously attached sessions have a grace period.
      if (!session.owner) stop(session)
      throw err
    }
    session.owner = event.sender
    watchOwner(event.sender)
  }

  return { attach, release }
}

module.exports = { createDesktopSessionHost }
