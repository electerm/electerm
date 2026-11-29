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

export function graphicsTarget (session, route, query, webUrl) {
  return window.et.graphicsTarget ? window.et.graphicsTarget(session, route, query) : webUrl()
}
