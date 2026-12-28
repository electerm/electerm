// Password-authenticated LAN signaling. Media and input stay on WebRTC.
// Closing either end of the authenticated socket ends the whole session.
const { hostLogin, viewerLogin } = require('./remote-password')
const { isIPv4 } = require('node:net')
const { networkInterfaces } = require('node:os')
const tls = require('node:tls')
const { promisify } = require('node:util')

const maxSize = 64 * 1024
const protocol = 'electerm-remote/2'
// In both mode a previous viewer can still use the static registration.
const dualProtocol = 'electerm-remote/3'
const tlsOptions = { minVersion: 'TLSv1.3', ALPNProtocols: [dualProtocol, protocol] }

function isLanAddress (address) {
  return typeof address === 'string' && isIPv4(address) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.)/.test(address)
}

function addresses (includeInternal = false) {
  return Object.values(networkInterfaces()).flat()
    .filter(entry => includeInternal || !entry.internal)
    .map(entry => entry.address).filter(isLanAddress)
}

async function certificate () {
  const { pki, md } = require('node-forge')
  const keys = await promisify(pki.rsa.generateKeyPair)({ bits: 2048 })
  const cert = pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.validity.notAfter.setDate(cert.validity.notBefore.getDate() + 1)
  const subject = [{ name: 'commonName', value: 'Electerm Remote' }]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.sign(keys.privateKey, md.sha256.create())
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert) }
}

function checkSdp (sdp) {
  if (typeof sdp !== 'string' || sdp.length > maxSize || !sdp.startsWith('v=0\r\n')) {
    throw new Error('Invalid session description.')
  }
  return sdp
}

// Each side waits for a reply before sending the next message. After SDP,
// leave the socket open only to track disconnection.
function exchange (peer, next, fail) {
  let data = ''
  peer.setEncoding('utf8')
  peer.setKeepAlive(true, 10000)
  peer.on('data', async chunk => {
    data += chunk
    if (!next || data.length > maxSize) return fail()
    if (!data.includes('\n')) return
    try {
      const message = JSON.parse(data)
      data = ''
      // A profile read can be asynchronous. Process one message at a time.
      peer.pause()
      next = await next(message)
      peer.resume()
    } catch {
      fail()
    }
  })
}

function send (peer, message) {
  peer.write(JSON.stringify(message) + '\n')
}

function createSignaling (host, port, notify) {
  if (!isLanAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Use a private IPv4 address and a port between 1 and 65535.')
  }
  let server, socket, timer, retry
  let closed = false
  const pending = new Set()

  function close (reason) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    clearTimeout(retry)
    server?.close()
    for (const connection of pending) connection.destroy()
    socket?.destroy()
    notify('closed', reason)
  }

  function deadline (ms) {
    clearTimeout(timer)
    timer = setTimeout(() => close({ messageKey: 'remoteTimedOut' }), ms)
  }

  function fail (err) {
    close(err.message)
  }

  async function listen ({ record, temporary, isCurrent }) {
    if (!addresses(true).includes(host)) throw new Error('Select a local network interface.')
    const credentials = await certificate()
    if (closed) return
    let nextAttempt = 0
    const ALPNProtocols = record && temporary ? tlsOptions.ALPNProtocols : [protocol]
    server = tls.createServer({ ...tlsOptions, ALPNProtocols, ...credentials, handshakeTimeout: 5000 }, peer => {
      if (closed || socket || !ALPNProtocols.includes(peer.alpnProtocol) || !isLanAddress(peer.remoteAddress)) {
        return peer.destroy()
      }
      // A failed login must neither consume the temporary password nor
      // tear down the listener. Limit the rate of password attempts.
      const delay = nextAttempt - Date.now()
      if (delay > 0) peer.pause()
      const resume = delay > 0 && setTimeout(() => peer.resume(), delay)
      const timeout = setTimeout(() => peer.destroy(), 15000)
      peer.once('close', () => {
        clearTimeout(timeout)
        clearTimeout(resume)
        if (socket === peer) close({ messageKey: 'remotePeerDisconnected' })
      })
      peer.on('error', () => peer.destroy())
      async function current () {
        if (isCurrent && !await isCurrent()) close('Remote password settings changed. Please reconnect.')
        return !closed && !peer.destroyed
      }
      exchange(peer, async start => {
        nextAttempt = Date.now() + 1000
        if (!await current()) return
        const dual = peer.alpnProtocol === dualProtocol
        const login = hostLogin(peer, record || temporary.registration(), start, dual ? temporary.registration() : undefined)
        send(peer, login.loginResponse)
        return async finish => {
          if (!await current()) return
          const hostProof = login.finish(finish)
          clearTimeout(timeout)
          socket = peer
          server.close()
          server = null
          deadline(10000)
          send(peer, hostProof)
          return offer => {
            const sdp = checkSdp(offer)
            deadline(30000)
            notify('authenticated', { viewer: peer.remoteAddress, sdp })
          }
        }
      }, () => peer.destroy())
    })
    server.maxConnections = 1
    server.on('connection', peer => {
      pending.add(peer)
      peer.once('close', () => pending.delete(peer))
    })
    server.on('error', fail)
    const mode = !record ? 'temporary' : temporary ? 'both' : 'static'
    server.listen(port, host, () => notify('listening', mode))
  }

  async function connect (sdp, password) {
    checkSdp(sdp)
    const login = await viewerLogin(password)
    if (closed) return
    deadline(15000)
    dial(sdp, login, 0)
  }

  function dial (sdp, login, attempt) {
    if (closed) return
    let connected = false
    // Trust is established per connection by OPAQUE and TLS channel binding.
    const peer = tls.connect({ ...tlsOptions, host, port, rejectUnauthorized: false }, () => {
      connected = true
      if (!tlsOptions.ALPNProtocols.includes(peer.alpnProtocol)) return close('Not an Electerm Remote host.')
      send(peer, login.start(peer.alpnProtocol === dualProtocol))
    })
    socket = peer
    let authenticated = false
    const end = () => close({ messageKey: authenticated ? 'remotePeerDisconnected' : 'remoteAuthenticationFailed' })
    peer.once('close', end)
    peer.on('error', err => {
      if (closed || socket !== peer) return
      // A tab reload can beat the host's next listener. Retry only refused
      // connections before login, within the original handshake deadline.
      if (connected || err.code !== 'ECONNREFUSED' || attempt >= 4) return fail(err)
      peer.removeListener('close', end)
      socket = null
      retry = setTimeout(() => dial(sdp, login, attempt + 1), 200 * 2 ** attempt)
    })
    exchange(peer, response => {
      const result = login.finish(peer, response)
      send(peer, result.request)
      return hostProof => {
        result.check(hostProof)
        authenticated = true
        deadline(30000)
        send(peer, sdp)
        return answer => {
          clearTimeout(timer)
          notify('answer', checkSdp(answer))
        }
      }
    }, () => {
      // Wait for the listener to release its one connection slot before
      // offering a retry. The handshake deadline still bounds this wait.
      if (authenticated) end()
      else peer.end()
    })
  }

  function answer (sdp) {
    clearTimeout(timer)
    send(socket, checkSdp(sdp))
  }

  return { listen, connect, answer, close }
}

module.exports = { addresses, isLanAddress, createSignaling, certificate, checkSdp }
