const { isIPv6 } = require('net')

// Socket APIs use bare IPv6 addresses. A combined host:port needs brackets.
module.exports = function formatHostPort (host, port) {
  return isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`
}
