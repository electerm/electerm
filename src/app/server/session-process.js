const { supportsLocalCwd } = require('./local-cwd')
const { fork } = require('child_process')
const path = require('path')
const { randomUUID } = require('node:crypto')
const log = require('../common/log')
const { getFreePort } = require('../lib/free-port')
const { sessionType, supportsLocalShellIntegration } = require('./session')
const { createDesktopSessionProxy } = require('./desktop-session-proxy')
const authorization = require('./desktop-authorization')
// Only the desktop backend whose parent supervises utility processes sets this.
const createDesktopSession = process.env.ELECTERM_DESKTOP_SESSION_PORT === '1' && process.send
  ? createDesktopSessionProxy(process)
  : null

// Map to store active terminal processes (pid -> {child, port, ws})
const activeTerminals = new Map()

// A native desktop session belongs to its document even while its worker
// starts or tests a connection.
const nativeDocumentWorkers = new Map()
authorization.on('revoke', documentId => {
  for (const [child, owner] of nativeDocumentWorkers) {
    if (owner === documentId) child.kill()
  }
})

const MIN_PORT = 30975
const MAX_PORT = 65534
// Start native WebSocket sessions in the same worker range as the test app.
let lastPort = (process.env.NODE_TEST && Number(process.env.E2E_SERVER_PORT)) || MIN_PORT
// how many ports to walk from the last one before getFreePort starts probing
// at random
const PORT_TRIES = 500
// Add a set to track ports that are currently being assigned
const pendingPorts = new Set()

function getPort (fromPort = MIN_PORT) {
  // Use the last port + 1 or start over if we've reached MAX_PORT
  let startPort = lastPort >= MAX_PORT ? MIN_PORT : lastPort + 1

  // Skip ports that are currently being assigned
  while (pendingPorts.has(startPort)) {
    startPort = startPort >= MAX_PORT ? MIN_PORT : startPort + 1
  }

  // Mark this port as pending
  pendingPorts.add(startPort)

  // bind probe, not connect probe: see ../lib/free-port.js -- a Windows
  // reserved port looks free to a connect and then refuses to bind
  return getFreePort({
    from: startPort,
    host: '127.0.0.1',
    tries: PORT_TRIES
  })
    .then(freePort => {
      // Remember this port for next time
      lastPort = freePort
      return freePort
    })
    .catch(err => {
      // we could not bind anywhere, not even at random: do not let the next
      // attempt walk into the exact same window again
      lastPort = startPort + PORT_TRIES > MAX_PORT
        ? MIN_PORT
        : startPort + PORT_TRIES
      throw err
    })
    .finally(() => {
      pendingPorts.delete(startPort)
    })
}

function runSessionServer (type, port, desktopPid, documentId) {
  let child
  if (port === undefined) {
    if (!createDesktopSession) throw new Error('Desktop session supervisor unavailable')
    child = createDesktopSession(desktopPid, type, documentId)
  } else {
    const env = { ...process.env }
    if (documentId) {
      // A navigation may have committed while getPort() was waiting.
      if (!authorization.isAuthorized(documentId)) throw new Error('auth required')
      env.tokenElecterm = documentId
    }
    delete env.ELECTRON_RUN_AS_NODE
    child = fork(path.resolve(__dirname, './session-server.js'), {
      env: { wsPort: String(port), type, ...env },
      cwd: process.cwd()
    })
    if (documentId) {
      nativeDocumentWorkers.set(child, documentId)
      child.once('close', () => nativeDocumentWorkers.delete(child))
    }
  }
  return new Promise((resolve, reject) => {
    const onExit = code => {
      cleanup()
      reject(new Error(`session server exited before it was ready (code ${code})`))
    }
    const onError = err => {
      cleanup()
      child.kill()
      reject(err)
    }
    const onReady = m => {
      if (m?.serverInited === true) {
        cleanup()
        resolve(child)
      } else if (m?.serverInited === false) {
        onError(new Error(m.error?.message || 'Session worker failed to start'))
      }
    }
    function cleanup () {
      child.removeListener('message', onReady)
      child.removeListener('exit', onExit)
      child.removeListener('error', onError)
    }
    child.on('message', onReady)
    child.once('exit', onExit)
    child.once('error', onError)
  })
}

async function sendMsgToChildProcess (pid, msg, timeoutMs = 0) {
  const child = typeof pid === 'object' ? pid : activeTerminals.get(pid)?.child
  if (!child) {
    throw new Error(`Terminal with PID ${pid} not found`)
  }

  return new Promise((resolve, reject) => {
    let timer = null
    let settled = false
    const entry = { id: msg.id, settle: null }
    const cleanup = () => {
      child.removeListener('message', responseHandler)
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      const pending = pendingChildRequests.get(child)
      if (pending) {
        pending.delete(entry)
        if (!pending.size) {
          pendingChildRequests.delete(child)
        }
      }
    }
    const doReject = (err) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(err)
    }
    entry.settle = doReject
    const responseHandler = (response) => {
      if (response && response.id === msg.id) {
        if (settled) {
          return
        }
        settled = true
        cleanup()
        if (response.error) {
          reject(response.error)
        } else {
          resolve(response.data)
        }
      }
    }

    // Track pending requests per child so a child exit settles them
    // instead of leaving callers hanging forever (see onChildExit).
    let pending = pendingChildRequests.get(child)
    if (!pending) {
      pending = new Set()
      pendingChildRequests.set(child, pending)
    }
    pending.add(entry)

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        doReject(new Error(`Session request "${msg.action}" timed out after ${timeoutMs}ms (session may be dead)`))
      }, timeoutMs)
      if (timer.unref) {
        timer.unref()
      }
    }

    child.on('message', responseHandler)
    try {
      child.send({
        type: 'common',
        data: msg
      })
    } catch (err) {
      doReject(err)
    }
  })
}

// Pending sendMsgToChildProcess entries, keyed by child process.
// A child can die (crash on connection loss, cleanup on disconnect)
// while requests are in flight — reject them instead of hanging.
const pendingChildRequests = new Map()

function onChildExit (child) {
  // Settle in-flight requests first: removing listeners without settling
  // used to leave callers (exec-cmd, run-cmd) hanging forever.
  const pending = pendingChildRequests.get(child)
  if (pending) {
    pendingChildRequests.delete(child)
    for (const entry of pending) {
      try {
        entry.settle(new Error('Session process exited before responding'))
      } catch (_) {
        // ignore settle errors during teardown
      }
    }
  }
  // Remove all pending message listeners to prevent memory leaks
  // if the child exits before responding to sendMsgToChildProcess calls
  child.removeAllListeners('message')
}

/**
 * Forward a child's interactive message to the renderer and route the answer
 * back. Only prompts get a reply listener: `session-interactive-close` is the
 * child taking a prompt back, nothing will ever answer it, and registering a
 * listener for it would leak one per abandoned prompt on the long-lived ws.
 * The child can also be gone by the time the user clicks cancel, and
 * `child.send` throws once the IPC channel is closed.
 */
function forwardInteractive (child, ws, connection) {
  const prompts = new Map()
  child.once('exit', () => {
    for (const prompt of prompts.values()) prompt.dispose()
    prompts.clear()
  })
  return (m) => {
    const { type, data } = m
    if (type !== 'common') {
      return
    }
    const peer = ws.currentSessionPeer
      ? ws.currentSessionPeer(child.sessionOwners?.get(data?.tabId))
      : (connection?.peer || ws)
    if (data?.action === 'session-interactive-close') {
      const prompt = prompts.get(data.id)
      // A prompt belongs to the port that displayed it, including when
      // two ports briefly overlap during a handoff.
      const recipient = prompt?.peer || peer
      recipient?.s(data)
      prompt?.dispose()
      prompts.delete(data.id)
      return
    }
    peer?.s(data)
    if (data?.action !== 'session-interactive') return
    const answer = ({ results }) => {
      prompts.delete(data.id)
      if (!child.connected) {
        return
      }
      try {
        child.send({ id: data.id, results })
      } catch (err) {
        log.warn('send interactive reply to session process failed', err.message)
      }
    }
    if (!peer) return answer({ results: [] })
    const dispose = peer.once(answer, data.id)
    if (dispose) prompts.set(data.id, { peer, dispose })
  }
}

function ownsSshConnection (terminal, pid, ws, pageOwner) {
  const connection = terminal?.connection
  if (!ws || !connection?.peer) return false
  if (terminal.child.sessionOwners) {
    return !!ws.documentId && ws.documentId === terminal.child.sessionOwners.get(pid)
  }
  if (ws === connection.peer) return true
  if (ws.documentId || connection.peer.documentId) return ws.documentId === connection.peer.documentId
  return !!pageOwner && pageOwner === connection.pageOwner
}

exports.terminal = async function (initOptions, ws, uid, sshPageOwner) {
  const type = sessionType(initOptions)
  const pid = initOptions.uid
  const desktop = ws?.isDesktop === true
  const { shareFrom, ...options } = initOptions
  const shareToken = type === 'ssh' && options.enableSsh !== false ? randomUUID() : undefined
  if (shareFrom !== undefined) {
    const source = activeTerminals.get(shareFrom?.pid)
    const connection = source?.connection
    if (!ownsSshConnection(source, shareFrom?.pid, ws, sshPageOwner) || !shareToken || shareFrom.token !== source.shareToken ||
        desktop !== !!source.child.attachToken || activeTerminals.has(pid)) {
      throw new Error('Source SSH connection unavailable')
    }
    if (ws.documentId && !authorization.isAuthorized(ws.documentId)) throw new Error('Desktop document unavailable')
    connection.peer = ws
    const { child, port } = source
    await sendMsgToChildProcess(child, {
      id: uid,
      action: 'share-ssh-terminal',
      body: { sourcePid: shareFrom.pid, options, shareToken, documentId: ws.documentId }
    })
    if (activeTerminals.has(pid) || (ws.documentId && !authorization.isAuthorized(ws.documentId))) {
      if (child.connected) child.send({ type: 'release-ssh-shell', pid })
      throw new Error('SSH tab unavailable')
    }
    activeTerminals.set(pid, { child, port, connection, shareToken })
    return desktop ? { pid, attachToken: shareToken, shareToken } : { pid, port, shareToken }
  }
  const port = desktop ? undefined : await getPort()
  const child = await runSessionServer(type, port, pid, ws?.documentId)
  const connection = shareToken && { peer: ws, pageOwner: typeof sshPageOwner === 'string' && sshPageOwner }
  if (type === 'ssh') {
    child.on('message', forwardInteractive(child, ws, connection))
    child.on('message', message => {
      if (message?.type === 'ssh-shell-closed' && activeTerminals.get(message.pid)?.child === child) {
        activeTerminals.delete(message.pid)
      }
    })
  }
  child.on('exit', () => {
    onChildExit(child)
    // A reconnect can already have registered the new connection for this tab.
    for (const [id, entry] of activeTerminals) {
      if (entry.child === child) activeTerminals.delete(id)
    }
  })
  let created
  if (type !== 'ftp') {
    try {
      created = await sendMsgToChildProcess(child, {
        id: uid,
        action: 'create-terminal',
        body: options
      })
    } catch (err) {
      child.kill()
      throw err
    }
  }

  // A slow connection from a previous document must never replace a new
  // session that has already reopened the same tab.
  if (ws?.documentId && !authorization.isAuthorized(ws.documentId)) {
    child.kill()
    throw new Error('Desktop document unavailable')
  }

  // Reconnecting a tab replaces its shell. Other tabs can still own the worker.
  const existingEntry = activeTerminals.get(pid)
  if (existingEntry) {
    if (existingEntry.shareToken) existingEntry.child.send({ type: 'release-ssh-shell', pid })
    else existingEntry.child.kill()
    activeTerminals.delete(pid)
  }

  // Store the terminal process in the map
  activeTerminals.set(pid, {
    child,
    port,
    connection,
    shareToken
  })

  const session = desktop ? { pid, attachToken: child.attachToken } : { pid, port }
  if (created?.acceptedPasswordPrompt) session.acceptedPasswordPrompt = created.acceptedPasswordPrompt
  if (shareToken) session.shareToken = shareToken
  if (type === 'local' && supportsLocalCwd) {
    session.supportsLocalCwd = true
    session.supportsStartupCwd = true
  }
  if (type === 'local' && !supportsLocalShellIntegration()) session.supportsShellIntegration = false
  return session
}

exports.testConnection = async function (initOptions, ws, uid) {
  const type = sessionType(initOptions)
  const desktop = ws?.isDesktop === true
  const port = desktop ? undefined : await getPort()
  const child = await runSessionServer(type, port, uid, ws?.documentId)

  if (type === 'ssh' && ws) {
    child.on('message', forwardInteractive(child, ws))
  }

  child.once('exit', () => onChildExit(child))
  try {
    return await sendMsgToChildProcess(child, {
      id: uid,
      action: 'test-terminal',
      body: initOptions
    }, 60000)
  } finally {
    child.kill()
  }
}

/**
 * Get terminal instance by pid
 * @param {string} pid - Process ID of the terminal
 * @returns {object|null} Terminal instance or null if not found
 */
exports.terminals = function (pid) {
  const terminal = activeTerminals.get(pid)
  if (!terminal) {
    return null
  }

  return {
    runCmd: async (cmd, id) => {
      return sendMsgToChildProcess(pid, {
        id,
        action: 'run-cmd',
        body: { cmd, pid }
      })
    },
    execCommand: async (cmd, timeoutMs, id) => {
      // Parent-side backstop: the child bounds the command itself with
      // timeoutMs, so allow it plus a margin for IPC round-trips.
      const parentTimeout = (Number(timeoutMs) > 0 ? Number(timeoutMs) : 120000) + 30000
      return sendMsgToChildProcess(pid, {
        id,
        action: 'exec-cmd',
        body: { cmd, pid, timeoutMs }
      }, parentTimeout)
    },
    manageTunnel: (request, id, ws, pageOwner) => {
      if (ownsSshConnection(terminal, pid, ws, pageOwner)) terminal.connection.peer = ws
      return sendMsgToChildProcess(pid, {
        id,
        action: 'manage-ssh-tunnel',
        body: { pid, request }
      }, 30000)
    },
    resize: (cols, rows, id) => {
      // Fire-and-forget, but bound the pending IPC listener with a timeout
      // so a slow/dead child can not accumulate 'message' handlers on resize
      // floods (fit sends resize on every layout change).
      sendMsgToChildProcess(pid, {
        id,
        action: 'resize-terminal',
        body: { cols, rows, pid }
      }, 10000).catch(() => {})// Ignore errors for resize
    },
    toggleTerminalLog: (id) => {
      sendMsgToChildProcess(pid, {
        id,
        action: 'toggle-terminal-log',
        body: { pid }
      }, 10000).catch(() => {})
    },
    toggleTerminalLogTimestamp: (id) => {
      sendMsgToChildProcess(pid, {
        id,
        action: 'toggle-terminal-log-timestamp',
        body: { pid }
      }, 10000).catch(() => {})
    },
    setTerminalLogPath: (id, logPath) => {
      sendMsgToChildProcess(pid, {
        id,
        action: 'set-terminal-log-path',
        body: { pid, logPath }
      }, 10000).catch(() => {})
    },
    startTerminalLogFile: (id, logFilePath, addTimeStampToTermLog) => {
      sendMsgToChildProcess(pid, {
        id,
        action: 'start-terminal-log-file',
        body: { pid, logFilePath, addTimeStampToTermLog }
      }, 10000).catch(() => {})
    }
  }
}

/**
 * Clean up all active terminals
 */
exports.cleanupTerminals = function () {
  for (const [pid, terminal] of activeTerminals) {
    terminal.child.kill()
    activeTerminals.delete(pid)
  }
}

// Clean up on process exit
process.on('SIGINT', () => {
  exports.cleanupTerminals()
  process.exit()
})
process.on('SIGTERM', () => {
  exports.cleanupTerminals()
  process.exit()
})
