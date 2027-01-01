// Only the desktop entry installs the session transport. An opted-in backend
// has no TCP listener, so a missing capability is an error at creation time.
export function ownSession (session, host, signal) {
  if (!host.openSessionSocket) return session
  if (!session?.pid || !session.attachToken) throw new Error('Desktop session unavailable')
  if (signal) {
    const release = () => releaseSession(session, host)
    if (signal.aborted) {
      release()
      return
    }
    signal.addEventListener('abort', release, { once: true })
  }
  return session
}

export function releaseSession (session, host = window.et) {
  if (session?.attachToken) host.releaseSession(session).catch(error => console.warn('Release session failed', error.message))
}

export function openTerminalSocket (session, host, getWsUrl) {
  if (host.openSessionSocket) {
    return host.openSessionSocket(session, { route: 'terminals', id: session.pid, query: {}, protocols: [] })
  }
  return new WebSocket(getWsUrl(session.port))
}

// The pane closed while the server was creating the session. A desktop
// session can be released directly. A web pty needs a brief connection so
// the server receives the close event and cleans up its child process.
export function releaseUnusedSession (session, host, getWsUrl) {
  if (session?.attachToken) {
    releaseSession(session, host)
  } else if (session?.port) {
    try {
      const socket = openTerminalSocket(session, host, getWsUrl)
      socket.onopen = () => socket.close()
    } catch (_e) {}
  }
}

export function graphicsTarget (session, route, query, webUrl) {
  return window.et.graphicsTarget ? window.et.graphicsTarget(session, route, query) : webUrl()
}
