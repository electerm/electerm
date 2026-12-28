process.env.NODE_ENV = 'development'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { algDefault, bookmarkAlgorithms } = require('../../app/server/ssh2-alg')
const { algorithmChoices } = require('../../app/server/ssh2-supported')
const {
  DEFAULT_CIPHER,
  DEFAULT_SERVER_HOST_KEY,
  SUPPORTED_KEX,
  SUPPORTED_SERVER_HOST_KEY,
  SUPPORTED_CIPHER,
  SUPPORTED_MAC,
  SUPPORTED_COMPRESSION
} = require('@electerm/ssh2/lib/protocol/constants.js')

// name in the config -> the ssh2 list it is validated against
const listSpec = [
  ['kex', SUPPORTED_KEX],
  ['hmac', SUPPORTED_MAC],
  ['compress', SUPPORTED_COMPRESSION],
  ['cipher', SUPPORTED_CIPHER],
  ['serverHostKey', SUPPORTED_SERVER_HOST_KEY]
]

describe('ssh2 algorithm lists', () => {
  test('the editor and the first handshake use the same supported defaults', () => {
    const defaults = bookmarkAlgorithms({})
    assert.deepEqual(algorithmChoices().defaults, defaults)
    for (const [key, supported] of listSpec) {
      const list = defaults[key]
      assert.ok(list.length > 0)
      assert.deepEqual(list, [...new Set(list)])
      assert.deepEqual(list.filter(name => !supported.includes(name)), [])
      assert.deepEqual(bookmarkAlgorithms({ [key]: [] }), defaults)
    }
  })

  test('explicit lists keep their supported names in order and never enable other algorithms', () => {
    for (const [key, supported] of listSpec) {
      const [first, second] = supported
      const unknown = 'unknown-test-algorithm'
      const bookmark = { [key]: [second, unknown, first] }
      assert.deepEqual(bookmarkAlgorithms(bookmark), { ...algDefault(), [key]: [second, first] })
      assert.throws(() => bookmarkAlgorithms({ [key]: [unknown] }), /No supported SSH/)
    }
  })

  test('keep the legacy kex old devices use', () => {
    const { kex } = algDefault()
    for (const legacy of [
      'diffie-hellman-group1-sha1',
      'diffie-hellman-group14-sha1',
      'diffie-hellman-group-exchange-sha1'
    ]) {
      assert.ok(kex.includes(legacy), `algDefault().kex is missing ${legacy}`)
    }
  })

  test('modern algorithms precede legacy entries even when both are runtime defaults', () => {
    const { cipher, serverHostKey, hmac } = algDefault()
    const modernCiphers = DEFAULT_CIPHER.filter(name => !name.endsWith('-cbc'))
    const modernKeys = DEFAULT_SERVER_HOST_KEY.filter(name => !['ssh-rsa', 'ssh-dss'].includes(name))
    assert.deepEqual(cipher.slice(0, modernCiphers.length), modernCiphers)
    assert.deepEqual(serverHostKey.slice(0, modernKeys.length), modernKeys)
    for (const name of cipher.filter(name => name.endsWith('-cbc'))) {
      assert.ok(cipher.indexOf(name) > cipher.indexOf('aes128-gcm'))
    }
    assert.ok(hmac.indexOf('hmac-sha2-256-etm@openssh.com') < hmac.indexOf('hmac-sha1'))
    for (const name of [
      'aes128-gcm', 'aes256-gcm', 'aes256-cbc', 'aes192-cbc', 'aes128-cbc',
      'blowfish-cbc', '3des-cbc', 'arcfour256', 'arcfour128', 'arcfour'
    ]) {
      assert.equal(cipher.includes(name), SUPPORTED_CIPHER.includes(name), name)
    }
    for (const name of ['ssh-rsa', 'ssh-dss']) {
      assert.equal(serverHostKey.includes(name), SUPPORTED_SERVER_HOST_KEY.includes(name), name)
    }
  })
})
