/**
 * all supported ssh2 algorithms config
 */
const nodeCrypto = require('crypto')
const browserDH = require('diffie-hellman/browser')

nodeCrypto.createDiffieHellmanGroup = browserDH.createDiffieHellmanGroup
nodeCrypto.createDiffieHellman = browserDH.createDiffieHellman

// keep this below the crypto patch above: ssh2 captures
// crypto.createDiffieHellman(Group) when its protocol modules load
const { supported, onlySupported, algDefault } = require('./ssh2-supported')
exports.algDefault = algDefault

const negotiationFailures = {
  'no matching C->S cipher': 'cipher',
  'no matching S->C cipher': 'cipher',
  'no matching C->S MAC': 'hmac',
  'no matching S->C MAC': 'hmac',
  'no matching host key format': 'serverHostKey'
}

exports.canRetryWithAltAlgorithms = (err, bookmark = {}) =>
  typeof err?.message === 'string' && Object.entries(negotiationFailures).some(
    ([message, key]) => err.message.includes(message) && !bookmark[key]?.length
  )

// A failed negotiation can be retried with the legacy CBC ciphers and
// ssh-rsa/ssh-dss host keys that older devices still require.
exports.algAlt = () => ({
  ...algDefault(),
  cipher: onlySupported([
    'aes128-ctr',
    'aes192-ctr',
    'aes256-ctr',
    'aes128-gcm',
    'aes128-gcm@openssh.com',
    'aes256-gcm',
    'aes256-gcm@openssh.com',
    'aes256-cbc',
    'aes192-cbc',
    'aes128-cbc',
    'blowfish-cbc',
    '3des-cbc',
    'arcfour256',
    'arcfour128',
    'arcfour'
  ], supported.cipher),
  serverHostKey: onlySupported([
    'ssh-rsa',
    'ssh-ed25519',
    'ssh-mldsa44-ed25519',
    'ssh-mldsa44-ed25519@openssh.com',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'ssh-dss',
    'rsa-sha2-512',
    'rsa-sha2-256'
  ], supported.serverHostKey)
})

exports.bookmarkAlgorithms = (bookmark, legacy = false) => {
  const algorithms = legacy ? exports.algAlt() : algDefault()
  for (const [key, names] of Object.entries(supported)) {
    const preference = bookmark[key]
    if (preference == null || preference.length === 0) continue
    // Imported bookmarks can come from a different runtime. Preserve the
    // supported subset in order and never widen an explicit list to defaults.
    const usable = Array.isArray(preference) ? onlySupported(preference, names) : []
    if (!usable.length) throw new Error(`No supported SSH ${key} algorithm in bookmark: ${preference}`)
    algorithms[key] = usable
  }
  return algorithms
}
