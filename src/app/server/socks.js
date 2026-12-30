/**
 * socks proxy wrapper
 */

const http = require('http')
const https = require('https')
const { isIP } = require('net')
const { unescape } = require('querystring')
const formatHostPort = require('../common/format-host-port')

/**
 * url hostname without the brackets a URL keeps around an IPv6 literal
 * @param {string} hostname
 * @return {string}
 */
function plainHostname (hostname) {
  return hostname.replace(/^\[(.*)\]$/, '$1')
}

/**
 * socks proxy address from a URL hostname
 * URL keeps the brackets around an IPv6 hostname ([::1]), which is not
 * something net.connect can resolve, so drop them, and use net.isIP so
 * compressed IPv6 forms like ::1 or fe80::1 count as an ip as well
 * @param {string} hostname
 * @return {object} {ipaddress} or {host}
 */
function proxyAddress (hostname) {
  const addr = plainHostname(hostname)
  return isIP(addr) ? { ipaddress: addr } : { host: addr }
}

function parseUrl (str) {
  try {
    return new URL(str)
  } catch (e) {
    console.log(`parse url error: ${e.message}, url: ${str}`)
  }
}

module.exports = (initOptions) => {
  const {
    readyTimeout,
    host,
    port,
    proxy
  } = initOptions
  const proxyURL = parseUrl(proxy)
  if (!proxyURL) {
    throw new Error('proxy format not right:', proxy)
  }
  // use http proxy
  const {
    protocol,
    hostname
  } = proxyURL
  // URL percent-encodes special characters in the credentials, even when they
  // were typed as is, and the proxy expects the plain text
  const username = unescape(proxyURL.username)
  const password = unescape(proxyURL.password)
  const proxyPort = Number(proxyURL.port)
  if (protocol === 'http:' || protocol === 'https:') {
    const secure = protocol === 'https:'
    const transport = secure ? https : http
    const proxyHost = plainHostname(hostname)
    const destination = formatHostPort(host, port)
    return new Promise((resolve, reject) => {
      const opts = {
        agent: false,
        protocol,
        hostname: proxyHost,
        port: proxyPort,
        path: destination,
        method: 'CONNECT',
        headers: { Host: destination }
      }
      if (secure) {
        // CONNECT's Host names the destination. Keep Node from deriving the
        // proxy's TLS identity from it. IP literals use the socket host, no SNI.
        opts.servername = isIP(proxyHost) ? '' : proxyHost
      }
      if (username) {
        const auth = Buffer.from(`${username}:${password}`).toString('base64')
        opts.headers['Proxy-Authorization'] = `Basic ${auth}`
      }
      const req = transport.request(opts)
      const timer = readyTimeout > 0 && setTimeout(() => {
        req.destroy(new Error('Proxy CONNECT timed out'))
      }, readyTimeout)
      req.once('error', err => {
        clearTimeout(timer)
        reject(err)
      })
      req.once('connect', (res, socket, head) => {
        clearTimeout(timer)
        if (res.statusCode < 200 || res.statusCode >= 300) {
          socket.destroy()
          return reject(new Error(`Proxy CONNECT failed (HTTP ${res.statusCode})`))
        }
        // A server greeting can arrive with the final CONNECT headers.
        if (head.length) socket.unshift(head)
        resolve({ socket })
      })
      req.end()
    })
  }
  // socks:// without a version number is SOCKS5, as the proxy-format wiki page
  // says and socks-proxy-agent reads it
  const type = protocol === 'socks:' || protocol.includes('5') ? 5 : 4
  const options = {
    proxy: {
      ...proxyAddress(hostname),
      port: proxyPort,
      type,
      userId: username,
      password
    },

    command: 'connect',
    timeout: readyTimeout,

    destination: {
      host,
      port
    }
  }
  // use socks proxy
  const { SocksClient } = require('socks')
  return SocksClient.createConnection(options)
}

module.exports.proxyAddress = proxyAddress
