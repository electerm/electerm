const { createHash } = require('node:crypto')
const { unescape } = require('node:querystring')

// Only the connection fields of a proxy URL are used by socks.js.
function proxyRoute (proxy) {
  if (!proxy) return
  const { protocol, hostname, port, username, password } = new URL(proxy)
  const http = protocol === 'http:' || protocol === 'https:'
  const transport = http ? protocol : (protocol === 'socks:' || protocol.includes('5') ? 5 : 4)
  // SOCKS4 sends only the user ID. HTTP sends no credentials without a user.
  const pass = transport === 4 || (http && !username) ? '' : unescape(password)
  return [transport, hostname, Number(port), unescape(username), pass]
}

// Compare routes across session workers without sending proxy credentials or
// command lines back to the renderer. Only a complete route can match a
// different connection, even when the source tab has since been closed.
function fileRoute (protocol, endpoints, proxy, command) {
  if (endpoints.some(([host, port, user]) => !host || !port || typeof user !== 'string' || (!user && protocol === 'ssh'))) return
  const route = JSON.stringify([protocol, endpoints, proxyRoute(proxy), command])
  return createHash('sha256').update(route).digest('hex')
}

function sshRoute ({ initOptions, conns = [], conn, proxyCommandArgs }) {
  // firstHopOptions has already put both bookmark formats in connection
  // order. ssh2 may only know the socket, so use the requested addresses
  // and the login that actually succeeded on each corresponding client.
  const hops = initOptions.connectionHoppings || []
  const clients = [...conns, conn]
  const endpoints = [initOptions, ...hops].map(({ host, port }, i) =>
    [host, Number(port || 22), clients[i]?.config.username])
  return fileRoute('ssh', endpoints, initOptions.proxy, proxyCommandArgs)
}

// Match iconv-lite's label normalization and follow its aliases without
// constructing the codec tables for every new session.
function filenameEncoding (label) {
  let name = String(label || 'utf8').toLowerCase().replace(/:\d{4}$|[^0-9a-z]/g, '')
  if (name === 'utf8') return name
  const codecs = require('iconv-lite/encodings')
  while (typeof codecs[name] === 'string') name = codecs[name]
  return name
}

// ssh2 uses the destination client's encoding, while the shell fallback
// uses the file pane's settings and can have a different filesystem root.
function sftpFileRoute (route, encode, fallback) {
  if (!route) return
  return [route, fallback ? 'exec' : 'sftp', filenameEncoding(encode)].join(':')
}

function ftpAccount ({ host, port, user = 'anonymous', proxy, secure, encode }) {
  // The proxy transport also replaces an empty login. Direct basic-ftp
  // only supplies its default if the username was omitted.
  const username = proxy ? user || 'anonymous' : user
  // ftp-client transcodes paths, but sends USER in the control socket's
  // encoding. Even aliases for UTF-8 can send a different non-ASCII login.
  const control = !encode || encode === 'utf-8' ? 'utf8' : 'latin1'
  const login = typeof username === 'string' ? Buffer.from(username, control).toString('hex') : undefined
  const endpoints = [[host, Number(port || 21), login, filenameEncoding(encode)]]
  return { username, fileRoute: fileRoute(secure ? 'ftps' : 'ftp', endpoints, proxy) }
}

module.exports = { sshRoute, sftpFileRoute, ftpAccount }
