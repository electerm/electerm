// One LAN-only TLS listener per invitation. SDP is the only
// application data on this connection. Media and input stay on WebRTC.
// Closing either end of the signaling socket ends the whole session.
const { isIPv4 } = require('node:net')
const { networkInterfaces } = require('node:os')
const tls = require('node:tls')
const { promisify } = require('node:util')

const maxSize = 64 * 1024
const protocol = 'electerm-remote/1'
const tlsOptions = { minVersion: 'TLSv1.3', ALPNProtocols: [protocol] }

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

// The viewer displays this value. The host types it locally before sharing.
// Both peers derive it from this particular TLS session, never from a
// bookmark, a field supplied by the other device, or a reusable password.
function pairingCode (socket) {
  const bytes = socket.exportKeyingMaterial(4, 'EXPORTER-Electerm-Remote-v1')
  return String(bytes.readUInt32BE() % 100000000).padStart(8, '0')
}

function createSignaling (host, port, notify) {
  if (!isLanAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Use a private IPv4 address and a port between 1 and 65535.')
  }
  let server, socket, offer, timer
  let closed = false
  const pending = new Set()

  function close (reason) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    server?.close()
    for (const connection of pending) connection.destroy()
    socket?.destroy()
    notify('closed', reason)
  }

  function deadline (ms) {
    clearTimeout(timer)
    timer = setTimeout(() => close('Electerm Remote timed out.'), ms)
  }

  function fail (err) {
    close(err.message)
  }

  function send (sdp) {
    if (typeof sdp !== 'string' || sdp.length > maxSize) throw new Error('Invalid session description.')
    socket.write(JSON.stringify(sdp) + '\n')
  }

  function receive (isHost) {
    socket.setKeepAlive(true, 10000)
    socket.once('close', () => close('The other computer disconnected.'))
    socket.on('error', fail)
    let data = ''
    let received = false
    socket.setEncoding('utf8')
    socket.on('data', chunk => {
      data += chunk
      if (received || data.length > maxSize) return close('Invalid signaling message.')
      if (!data.includes('\n')) return
      received = true
      try {
        const sdp = JSON.parse(data)
        if (typeof sdp !== 'string' || !sdp.startsWith('v=0\r\n')) throw new Error()
        if (isHost) {
          offer = sdp
          // Waiting for a person to approve or decline has no deadline.
          clearTimeout(timer)
          notify('request', socket.remoteAddress)
        } else {
          clearTimeout(timer)
          notify('answer', sdp)
        }
      } catch {
        close('Invalid session description.')
      }
    })
  }

  async function listen () {
    if (!addresses(true).includes(host)) throw new Error('Select a local network interface.')
    const credentials = await certificate()
    if (closed) return
    server = tls.createServer({ ...tlsOptions, ...credentials, handshakeTimeout: 5000 }, peer => {
      if (closed || socket || peer.alpnProtocol !== protocol || !isLanAddress(peer.remoteAddress)) {
        return peer.destroy()
      }
      socket = peer
      server.close()
      server = null
      deadline(10000)
      receive(true)
    })
    server.maxConnections = 1
    server.on('connection', peer => {
      pending.add(peer)
      peer.once('close', () => pending.delete(peer))
    })
    server.on('error', fail)
    server.listen(port, host, () => notify('listening'))
  }

  function connect (sdp) {
    deadline(12000)
    // Each invitation has a new, self-signed certificate. Authentication is
    // the out-of-band TLS channel binding above. Do not change global trust.
    socket = tls.connect({ ...tlsOptions, host, port, rejectUnauthorized: false }, () => {
      if (socket.alpnProtocol !== protocol) return close('Not an Electerm Remote host.')
      clearTimeout(timer)
      try {
        send(sdp)
        notify('code', pairingCode(socket))
      } catch (err) {
        fail(err)
      }
    })
    receive(false)
  }

  function approve (code) {
    if (closed || !offer || pairingCode(socket) !== code) {
      close('Pairing code did not match.')
      return
    }
    deadline(30000)
    const sdp = offer
    offer = null
    return sdp
  }

  function answer (sdp) {
    clearTimeout(timer)
    send(sdp)
  }

  return { listen, connect, approve, answer, close }
}

module.exports = { addresses, isLanAddress, createSignaling }
