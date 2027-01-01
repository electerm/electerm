import type { ClientEnvironment } from '../../types/platform'
import type { DesktopSession, FileSession, GraphicsRoute, GraphicsSize } from '../../types/socket'

type Transport = Pick<ClientEnvironment, 'openSessionSocket' | 'releaseSession'>
type UrlBuilder = (port?: number) => string

function hasTicket (session?: FileSession): session is DesktopSession {
  return !!session?.attachToken
}

function requireDesktopSession (session: FileSession): asserts session is DesktopSession {
  if (!session?.pid || !hasTicket(session)) throw new Error('Desktop session unavailable')
}

// Only the desktop entry installs the session transport. An opted-in backend
// has no TCP listener, so a missing capability is an error at creation time.
export function ownSession<T extends FileSession> (session: T, host: Transport, signal?: AbortSignal) {
  if (!host.openSessionSocket) return session
  requireDesktopSession(session)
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

export function releaseSession (session: FileSession | undefined, host: Transport = window.et) {
  if (!hasTicket(session)) return
  host.releaseSession?.(session).catch(error => console.warn('Release session failed', error.message))
}

export function openTerminalSocket (session: FileSession, host: Transport, getWsUrl: UrlBuilder) {
  if (host.openSessionSocket) {
    requireDesktopSession(session)
    return host.openSessionSocket(session, { route: 'terminals', id: session.pid, query: {}, protocols: [] })
  }
  return new WebSocket(getWsUrl(session.port))
}

// The pane closed while the server was creating the session. A desktop
// session can be released directly. A web pty needs a brief connection so
// the server receives the close event and cleans up its child process.
export function releaseUnusedSession (session: FileSession | undefined | void, host: Transport, getWsUrl: UrlBuilder) {
  if (session?.attachToken) {
    releaseSession(session, host)
  } else if (session?.port) {
    try {
      const socket = openTerminalSocket(session, host, getWsUrl)
      socket.onopen = () => socket.close()
    } catch (_e) {}
  }
}

export function graphicsTarget<Route extends GraphicsRoute> (session: FileSession, route: Route, query: GraphicsSize, webUrl: () => string) {
  if (!window.et.graphicsTarget) return webUrl()
  requireDesktopSession(session)
  return window.et.graphicsTarget(session, route, query)
}
