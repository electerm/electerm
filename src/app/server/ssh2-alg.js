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

exports.bookmarkAlgorithms = (bookmark) => {
  const algorithms = algDefault()
  for (const [key, names] of Object.entries(supported)) {
    const preference = bookmark[key]
    if (preference == null || preference.length === 0) continue
    // Imported bookmarks can come from a different runtime. Preserve the
    // supported subset in order and never widen an explicit list to defaults.
    const usable = Array.isArray(preference) ? onlySupported(preference, names) : []
    if (!usable.length) {
      const err = new Error(`No supported SSH ${key} algorithm in bookmark: ${preference}`)
      err.code = 'ERR_SSH_ALGORITHMS'
      throw err
    }
    algorithms[key] = usable
  }
  return algorithms
}
