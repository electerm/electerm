// Resolve capabilities in the backend runtime. The renderer may be a web browser.
const {
  DEFAULT_CIPHER, DEFAULT_SERVER_HOST_KEY,
  SUPPORTED_KEX, SUPPORTED_SERVER_HOST_KEY, SUPPORTED_CIPHER, SUPPORTED_MAC, SUPPORTED_COMPRESSION
} = require('@electerm/ssh2/lib/protocol/constants.js')

const supported = {
  kex: SUPPORTED_KEX,
  serverHostKey: SUPPORTED_SERVER_HOST_KEY,
  cipher: SUPPORTED_CIPHER,
  hmac: SUPPORTED_MAC,
  compress: SUPPORTED_COMPRESSION
}

const onlySupported = (list, available) => list.filter(name => available.includes(name))

const algDefault = () => ({
  kex: onlySupported([
    'mlkem768x25519-sha256',
    'sntrup761x25519-sha512',
    'sntrup761x25519-sha512@openssh.com',
    'curve25519-sha256', // (node v13.9.0 or newer)
    'curve25519-sha256@libssh.org', // (node v13.9.0 or newer)
    'diffie-hellman-group14-sha256',
    'diffie-hellman-group15-sha512',
    'diffie-hellman-group16-sha512',
    'diffie-hellman-group17-sha512',
    'diffie-hellman-group18-sha512',
    'ecdh-sha2-nistp256',
    'ecdh-sha2-nistp384',
    'ecdh-sha2-nistp521',
    'diffie-hellman-group-exchange-sha256',
    // legacy, for old devices/routers: only ever negotiated when the server
    // has nothing better to offer
    'diffie-hellman-group14-sha1',
    'diffie-hellman-group-exchange-sha1',
    'diffie-hellman-group1-sha1'
  ], supported.kex),
  hmac: onlySupported([
    'hmac-sha2-256',
    'hmac-sha2-512',
    'hmac-sha1',
    'hmac-md5',
    'hmac-sha2-256-96',
    'hmac-sha2-512-96',
    'hmac-ripemd160',
    'hmac-sha1-96',
    'hmac-md5-96',
    'hmac-sha2-256-etm@openssh.com',
    'hmac-sha2-512-etm@openssh.com',
    'hmac-sha1-etm@openssh.com'
  ], supported.hmac),
  compress: onlySupported([
    'zlib@openssh.com',
    'zlib',
    'none'
  ], supported.compress)
})

function algorithmChoices () {
  return {
    supported,
    defaults: { cipher: DEFAULT_CIPHER, serverHostKey: DEFAULT_SERVER_HOST_KEY, ...algDefault() }
  }
}

module.exports = { supported, onlySupported, algDefault, algorithmChoices }
