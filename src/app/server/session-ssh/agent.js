const { createHash } = require('crypto')
const { BaseAgent, createAgent, utils } = require('@electerm/ssh2')
const composite = require('@electerm/ssh2/lib/protocol/mldsa44-ed25519.js')

function blobFingerprint (data) {
  return 'SHA256:' + createHash('sha256').update(data).digest('base64').replace(/=+$/, '')
}

function fingerprint (key) {
  return blobFingerprint(key.getPublicSSH())
}

// OpenSSH displays the subject's fingerprint for a certificate. Use it
// for selection only, keeping distinct certificate blobs in the offer list.
function signerFingerprint (key) {
  const type = composite.certificates.get(key.type)
  if (!type || !key.certificate?.subject) return fingerprint(key)
  return blobFingerprint(composite.publicBlob(type, key.certificate.subject))
}

function matchesPin (key, identities) {
  return identities.includes(signerFingerprint(key)) ||
    (key.certificate && identities.includes(fingerprint(key)))
}

function identityFingerprint (value) {
  if (/^SHA256:[A-Za-z0-9+/]{43}$/.test(value)) return value
  const key = utils.parseKey(value)
  if (key instanceof Error || Array.isArray(key) || key.isPrivateKey()) {
    throw new Error('Expected an OpenSSH public key or SHA256 fingerprint')
  }
  return fingerprint(key)
}

// openssh-key-v1 keeps the public blob outside the encrypted payload. This
// also works for legacy bookmarks containing only a pasted private key.
function publicPart (data, passphrase) {
  const match = /^-----BEGIN OPENSSH PRIVATE KEY-----\s+([A-Za-z0-9+/=\s]+)-----END OPENSSH PRIVATE KEY-----$/.exec(String(data).trim())
  if (!match) {
    const key = utils.parseKey(data, passphrase)
    if (key?.getPublicSSH) return utils.parseKey(key.getPublicSSH())
    return
  }
  const blob = Buffer.from(match[1], 'base64')
  const magic = 'openssh-key-v1\0'
  if (blob.toString('ascii', 0, magic.length) !== magic) return
  let pos = magic.length
  // Skip the cipher, KDF name and KDF parameters.
  for (let i = 0; i < 3; i++) {
    if (pos + 4 > blob.length) return
    pos += 4 + blob.readUInt32BE(pos)
  }
  if (pos + 8 > blob.length || blob.readUInt32BE(pos) !== 1) return
  const start = pos + 8
  const end = start + blob.readUInt32BE(pos + 4)
  if (end > blob.length) return
  const key = utils.parseKey(blob.subarray(start, end))
  if (key?.isPrivateKey?.() === false) return key
}

function certificateIdentities (certificate, keys) {
  if (!certificate) return []
  const entries = Buffer.isBuffer(certificate) && certificate[0] === 0
    ? [certificate]
    : String(certificate).trim().split(/\r?\n/)
  const matches = []
  for (const entry of entries) {
    const key = certificateIdentity(entry, keys)
    if (key && !matches.some(match => match.getCertificateBuffer().equals(key.getCertificateBuffer()))) matches.push(key)
  }
  return matches
}

// The certificate contains a nonce followed by the subject's public-key
// fields. Offer it only with the agent key that can sign for that subject.
function certificateIdentity (certificate, keys) {
  const fields = Buffer.isBuffer(certificate) ? null : certificate.trim().split(/\s+/, 2)
  const data = fields ? Buffer.from(fields[1] || '', 'base64') : certificate
  if (data.length < 8) return
  const typeEnd = 4 + data.readUInt32BE(0)
  if (typeEnd + 4 > data.length) return
  const type = data.toString('ascii', 4, typeEnd)
  // OpenSSH 10.6 changed both the certificate and the underlying key name.
  // Let ssh2 validate the certificate structure and its text label first.
  const isComposite = type.startsWith('ssh-mldsa44-ed25519-cert')
  if (isComposite && !utils.parseKey(fields ? fields.join(' ') : data)?.certificate) return
  const start = typeEnd + 4 + data.readUInt32BE(typeEnd)
  for (const key of keys) {
    const certType = composite.certificateType(key.type) || key.type.replace(/@openssh\.com$/, '') + '-cert-v01@openssh.com'
    if (type !== certType) continue
    const publicData = key.getPublicSSH().subarray(4 + Buffer.byteLength(key.type))
    if (!publicData.equals(data.subarray(start, start + publicData.length))) continue
    // Preserve ssh2's parsed-key interface for signing with the raw agent key.
    return Object.assign(Object.create(key), { certificate: true, getCertificateBuffer: () => data })
  }
  // Some agents expose the certificate without a separate raw signer.
  if (isComposite) return keys.find(key => key.type === type && key.getCertificateBuffer?.().equals(data))
}

// A server can require two distinct public keys on one connection. Give
// ssh2 one signer per auth method so a partial success advances to the next.
class SingleKeyAgent extends BaseAgent {
  constructor (agent, key) {
    super()
    this.agent = agent
    this.key = key
  }

  getIdentities (callback) { callback(null, [this.key]) }

  sign (...args) { this.agent.sign(...args) }
}

async function * agentKeys (source, username) {
  const agent = typeof source === 'string' ? createAgent(source) : source
  const keys = await new Promise((resolve, reject) => {
    agent.getIdentities((error, keys) => error ? reject(error) : resolve(keys))
  })
  for (const key of keys) yield { type: 'agent', username, agent: new SingleKeyAgent(agent, key) }
}

class IdentityAgent extends BaseAgent {
  constructor (socket, identities, selection, certificate, fileIdentities, pinned) {
    super()
    this.agent = createAgent(socket)
    this.identities = [...identities]
    this.selection = selection
    this.fileIdentities = fileIdentities
    this.pinned = pinned
    this.certificate = certificate
    this.available = new Set()
  }

  getIdentities (callback) {
    this.agent.getIdentities((err, keys) => {
      this.available.clear()
      if (err) return callback(err)
      const remaining = new Map(keys.map(key => [fingerprint(key), key]))
      const signers = this.pinned ? keys.filter(key => matchesPin(key, this.identities)) : keys
      const preferred = certificateIdentities(this.certificate, signers)
      // ssh-add also loads companion certificates. Keep the configured
      // offer in declaration order and leave the raw key as a fallback.
      for (const key of preferred) remaining.delete(blobFingerprint(key.getCertificateBuffer()))
      for (const id of this.identities) {
        if (remaining.has(id)) {
          preferred.push(remaining.get(id))
          this.available.add(id)
        }
        remaining.delete(id)
      }
      if (this.selection === 'remaining') return callback(null, [...remaining.values()])
      // Without an explicit certificate, keep the agent's order for the
      // pinned key and all its native certificates, even when both exist.
      if (this.pinned && !this.certificate) return callback(null, signers)
      callback(null, this.selection === 'preferred' ? preferred : [...preferred, ...remaining.values()])
    })
  }

  alreadyOfferedFile (file) {
    return this.available.has(this.fileIdentities?.get(file))
  }

  sign (...args) {
    this.agent.sign(...args)
  }

  // Forwarding is a separate, explicitly enabled use of the system agent.
  getStream (callback) {
    this.agent.getStream(callback)
  }
}

module.exports = { agentKeys, certificateIdentities, fingerprint, IdentityAgent, identityFingerprint, publicPart, signerFingerprint, SingleKeyAgent }
