const path = require('node:path')

// Electron follows a fatal utility-process error with an exit event. Keep
// the error listener independent of the session, even after a stop times out.
function ignoreWorkerError () {}

function requestWorkerStop (child) {
  function kill () {
    try {
      return child.kill()
    } catch {
      return false
    }
  }
  if (child.pid !== undefined) return kill()

  // Electron assigns the PID on spawn. Keep this stop bound to the child
  // even if shutdown or the backend deadline retires its session first.
  function onSpawn () {
    child.removeListener('exit', onExit)
    kill()
  }
  function onExit () {
    child.removeListener('spawn', onSpawn)
  }
  child.once('spawn', onSpawn)
  child.once('exit', onExit)
  return true
}

// Each connection owns a utility process. Some protocols open several simultaneous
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

function createDesktopSessionHost (backend, env, { app, utilityProcess, MessageChannelMain, documents }) {
  const sessions = new Map()
  // Shared SSH shells can move independently, even though the worker lives
  // until the last shell closes. Each capability belongs to one document.
  const attachments = new Map()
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
    if (session.stopTimer) {
      if (closed && session.waitingForFiles) requestWorkerStop(session.child)
      return
    }
    // A direct kill can bypass JS cleanup on Windows. Give file workers
    // time to finish the default-app launch (bounded at five seconds).
    if (session.hasFileChannel && !closed) {
      try {
        session.child.postMessage({ type: 'stop-session' })
        session.waitingForFiles = true
        session.stopTimer = setTimeout(() => {
          requestWorkerStop(session.child)
          session.finish(1)
        }, 6000)
        session.stopTimer.unref()
        return
      } catch {
        // The worker may already have lost its message port.
      }
    }
    // Electron handles OS process reaping. Bound how long the backend waits
    // for an exit notification after a tab or window has released its worker.
    session.stopTimer = setTimeout(session.finish, 3000, 1)
    session.stopTimer.unref()
    if (!requestWorkerStop(session.child)) session.finish(1)
  }

  function start (token, pid, sessionType, documentId) {
    if (sessions.has(token)) return
    try {
      if (!documents.owner(documentId) || !validId(pid) || !sessionRoutes.has(sessionType)) {
        throw new Error('Invalid desktop session')
      }
      // Keep the executable, entry point, cwd and inherited environment main-owned.
      const child = utilityProcess.fork(modulePath, [], {
        cwd: process.cwd(),
        execArgv: [],
        env: { ...workerEnv, type: sessionType, electermSessionId: pid },
        serviceName: `Electerm ${sessionType} session`
      })
      const onMessage = data => {
        if (session.stopTimer) return
        if (sessionType === 'ssh' && data?.type === 'ssh-shell-added') {
          session.shared = true
          // The issuing tab can move while the worker is opening the new
          // shell. Bind it to the document that actually asked for it.
          if (documents.owner(data.documentId)) {
            attachments.set(data.token, { session, pid: data.pid, documentId: data.documentId })
          } else {
            releaseShell(session, data.token, data.pid)
          }
        } else if (data?.type === 'ssh-shell-closed') {
          for (const [key, entry] of attachments) {
            if (entry.session === session && entry.pid === data.pid) attachments.delete(key)
          }
        }
        reply(token, 'message', { data })
      }
      function finish (code) {
        if (sessions.get(token) !== session) return
        sessions.delete(token)
        for (const [key, entry] of attachments) {
          if (entry.session === session) attachments.delete(key)
        }
        clearTimeout(session.stopTimer)
        child.removeListener('message', onMessage)
        child.removeListener('exit', finish)
        reply(token, 'exit', { code })
      }
      const session = { child, token, sessionType, finish }
      sessions.set(token, session)
      attachments.set(token, { session, pid, documentId })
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
      start(token, msg.pid, msg.sessionType, msg.documentId)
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

  function requestCleanup (workers) {
    // On macOS child.kill() can block main until the worker exits. Start
    // every worker's graceful cleanup before the host reaps the first one.
    for (const { child } of workers) {
      try {
        child.postMessage({ type: 'stop-session' })
      } catch {
        // The normal stop path also covers closed IPC and pending spawns.
      }
    }
  }

  // A worker can still be connecting when its document goes away. Reap
  // whole workers together, but leave other windows' SSH shells running.
  function revoke (documentId) {
    const owned = new Set()
    const retained = new Set()
    for (const entry of attachments.values()) {
      if (entry.documentId === documentId) owned.add(entry.session)
      else retained.add(entry.session)
    }
    for (const session of retained) owned.delete(session)
    requestCleanup(owned)
    for (const [token, entry] of attachments) {
      if (entry.documentId === documentId && retained.has(entry.session)) {
        releaseShell(entry.session, token, entry.pid)
      }
    }
    for (const session of owned) stop(session)
  }
  documents.on('revoke', revoke)

  let closed = false
  function shutdown () {
    if (closed) return
    closed = true
    backend.removeListener('message', onMessage)
    backend.removeListener('disconnect', shutdown)
    app.removeListener('will-quit', shutdown)
    requestCleanup(sessions.values())
    for (const session of sessions.values()) {
      stop(session)
      session.finish(1)
    }
    documents.removeListener('revoke', revoke)
  }
  backend.on('message', onMessage)
  backend.once('disconnect', shutdown)
  app.once('will-quit', shutdown)

  function transfer (fromDocumentId, toDocumentId, endpoint) {
    const entry = attachments.get(endpoint?.attachToken)
    if (!entry || endpoint.pid !== entry.pid || entry.documentId !== fromDocumentId ||
        fromDocumentId === toDocumentId || !documents.isAuthorized(fromDocumentId) ||
        !documents.isAuthorized(toDocumentId) || !backend.connected || closed ||
        entry.session.stopTimer) {
      return false
    }
    const { session } = entry
    if (session.sessionType === 'ftp') {
      // A reload can replace the file client while the destination mounts.
      // Revoke the old ports before the new owner can attach to this worker.
      if (!entry.ftpId || endpoint.ftpId !== entry.ftpId) return false
      try {
        session.child.postMessage({ type: 'detach-ftp' })
      } catch {
        return false
      }
      entry.ftpId = null
    } else if (!sessionRoutes.get(session.sessionType).includes('terminals') || endpoint.ftpId) {
      return false
    }
    entry.documentId = toDocumentId
    reply(entry.session.token, 'transfer', { pid: entry.pid, documentId: toDocumentId })
    return !closed
  }

  function ownedAttachment (event, pid, token) {
    const entry = attachments.get(token)
    if (entry && (pid !== entry.pid || documents.owner(entry.documentId) !== event.sender)) {
      throw new Error('Desktop session unavailable')
    }
    return entry
  }

  // An MCP background job belongs to one shell, even on shared SSH.
  // Its owner changes on claim, independently of window focus.
  function terminalOwner (pid) {
    for (const entry of attachments.values()) {
      if (entry.pid === pid && !entry.session.stopTimer && documents.isAuthorized(entry.documentId) &&
          sessionRoutes.get(entry.session.sessionType).includes('terminals')) {
        return documents.owner(entry.documentId)
      }
    }
  }

  function releaseShell (session, token, pid) {
    attachments.delete(token)
    try {
      session.child.postMessage({ type: 'release-ssh-shell', pid })
    } catch {
      stop(session)
    }
  }

  function release (event, { pid, attachToken }) {
    const session = ownedAttachment(event, pid, attachToken)?.session
    if (session?.shared) {
      releaseShell(session, attachToken, pid)
    } else if (session) stop(session)
  }

  function attach (event, { pid, attachToken, requestId, channel } = {}) {
    const entry = ownedAttachment(event, pid, attachToken)
    const session = entry?.session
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
      if (route === 'sftp') session.hasFileChannel = true
      event.senderFrame.postMessage('session-port', { requestId }, [port2])
    } catch (err) {
      port1.close()
      port2.close()
      if (!entry.attached) release(event, { pid, attachToken })
      throw err
    }
    entry.attached = true
    if (session.sessionType === 'ftp' && route === 'sftp') entry.ftpId = id
  }

  return { attach, release, transfer, terminalOwner }
}

module.exports = { createDesktopSessionHost }
