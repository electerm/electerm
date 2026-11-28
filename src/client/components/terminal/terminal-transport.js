// Desktop registers its transport from its own entry point. Hosts that embed
// the shared client keep their native WebSocket and their existing URL builder.
export function configureTerminalTransport (options, host) {
  delete options.terminalTransport
  if (options.host && (!options.termType || options.termType === 'ssh') &&
      options.enableSsh !== false && typeof host.openSshTerminalSocket === 'function') {
    options.terminalTransport = 'messagePort'
    return host.openSshTerminalSocket
  }
}

export function openTerminalSocket (session, openDesktopSocket, getWsUrl) {
  if (openDesktopSocket && session.pid && session.attachToken) {
    return openDesktopSocket(session.pid, session.attachToken)
  }
  return new WebSocket(getWsUrl(session.port))
}
