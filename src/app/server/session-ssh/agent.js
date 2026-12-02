const { createHash } = require('crypto')
const { BaseAgent, createAgent, utils } = require('@electerm/ssh2')

function fingerprint (key) {
  return 'SHA256:' + createHash('sha256').update(key.getPublicSSH()).digest('base64').replace(/=+$/, '')
}

function identityFingerprint (value) {
  if (/^SHA256:[A-Za-z0-9+/]{43}$/.test(value)) return value
  const key = utils.parseKey(value)
  if (key instanceof Error || Array.isArray(key) || key.isPrivateKey()) {
    throw new Error('Expected an OpenSSH public key or SHA256 fingerprint')
  }
  return fingerprint(key)
}

class IdentityAgent extends BaseAgent {
  constructor (socket, identities, restricted = true) {
    super()
    this.agent = createAgent(socket)
    this.identities = [...identities]
    this.restricted = restricted
  }

  getIdentities (callback) {
    this.agent.getIdentities((err, keys) => {
      if (err) return callback(err)
      const remaining = new Map(keys.map(key => [fingerprint(key), key]))
      const preferred = []
      for (const id of this.identities) {
        if (remaining.has(id)) preferred.push(remaining.get(id))
        remaining.delete(id)
      }
      callback(null, this.restricted ? preferred : [...preferred, ...remaining.values()])
    })
  }

  sign (...args) {
    this.agent.sign(...args)
  }

  // Forwarding is a separate, explicitly enabled use of the system agent.
  getStream (callback) {
    this.agent.getStream(callback)
  }
}

module.exports = { IdentityAgent, identityFingerprint }
