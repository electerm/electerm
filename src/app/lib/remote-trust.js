// Trust belongs to this desktop profile. A fingerprint from a link is valid
// for that connection only and never modifies the remembered server keys.
const tls = require('node:tls')
const { createHash, X509Certificate } = require('node:crypto')
const { once } = require('node:events')
const { isIP } = require('node:net')
const { parseRemoteServer, canPinRemoteServer, isRemoteFingerprint } = require('../common/parse-quick-connect')

const key = 'remoteServerKeys'
let writes = Promise.resolve()

function validIdentity (server, fingerprint) {
  const address = parseRemoteServer(server)
  return address && canPinRemoteServer(address.host) &&
    address.host + ':' + address.port === server && isRemoteFingerprint(fingerprint)
}

async function list () {
  const entries = await require('./last-state').read(key, [])
  if (!Array.isArray(entries) || entries.some(entry => !validIdentity(entry?.server, entry?.fingerprint)) ||
    new Set(entries.map(entry => entry.server)).size !== entries.length) {
    throw new Error('Cannot read the trusted Electerm Remote servers.')
  }
  return entries
}

async function lookup (server) {
  return (await list()).find(item => item.server === server)?.fingerprint
}

function change (server, fingerprint, forget = false) {
  // Serialize read-modify-write across windows. A stale confirmation must
  // never replace or remove a different identity.
  const write = writes.then(async () => {
    const entries = await list()
    const current = entries.find(item => item.server === server)
    if (!validIdentity(server, fingerprint) || (current && current.fingerprint !== fingerprint)) {
      throw new Error('The trusted server changed. Review its fingerprint again.')
    }
    if (forget ? !current : current) return
    const next = forget ? entries.filter(item => item !== current) : [...entries, { server, fingerprint }]
    await require('./last-state').set(key, next)
  })
  writes = write.catch(() => {})
  return write
}

function fingerprint (cert) {
  const spki = cert.publicKey.export({ format: 'der', type: 'spki' })
  return createHash('sha256').update(spki).digest('base64url')
}

// BoringSSL in Electron can report a self-signed CA:FALSE leaf as
// UNABLE_TO_VERIFY_LEAF_SIGNATURE. Always verify the self-signature too.
function untrustedLeaf (code) {
  return code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
}

// Probe the certificate without sending an HTTP upgrade, room or static key.
// The real WebSocket always uses certificate validation, including a fresh
// check of the pin on its own TLS connection.
async function inspect (host, port, signal) {
  const socket = tls.connect({
    host, port, signal, servername: isIP(host) ? undefined : host, rejectUnauthorized: false
  })
  try {
    await once(socket, 'secureConnect')
    const cert = socket.getPeerX509Certificate()
    if (!socket.authorized) {
      if (!untrustedLeaf(socket.authorizationError) ||
        cert.subject !== cert.issuer || !cert.verify(cert.publicKey) ||
        Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) < Date.now()) {
        throw new Error('Remote server certificate verification failed: ' + socket.authorizationError)
      }
    }
    return { cert, authorized: socket.authorized, fingerprint: fingerprint(cert) }
  } finally {
    socket.destroy()
  }
}

function verifiedOptions (peer, expected) {
  if (!expected) {
    if (!peer.authorized) throw new Error('Verify the remote server fingerprint first.')
    return {}
  }
  if (peer.fingerprint !== expected) {
    throw new Error('Server fingerprint changed. Connection blocked. Verify the new key with the server operator. Expected SHA256:' +
      expected + ', received SHA256:' + peer.fingerprint)
  }
  return {
    agent: false,
    rejectUnauthorized: true,
    // Only this socket can anchor its chain at the verified non-CA leaf.
    ...(peer.authorized ? {} : { ca: peer.cert.toString(), allowPartialTrustChain: true }),
    checkServerIdentity (host, cert) {
      if (fingerprint(new X509Certificate(cert.raw)) !== expected) return new Error('Remote server fingerprint changed.')
      if (peer.authorized) return tls.checkServerIdentity(host, cert)
    }
  }
}

module.exports = { list, lookup, change, inspect, verifiedOptions, untrustedLeaf }
