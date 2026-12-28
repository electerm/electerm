/**
 * Integration tests for legacy / old-device SSH servers: legacy kex
 * (diffie-hellman-group1-sha1, diffie-hellman-group14-sha1 and
 * diffie-hellman-group-exchange-sha1), CBC ciphers, hmac-sha1/md5 and
 * ssh-rsa host keys — the crypto old routers, switches and embedded boxes
 * still speak.
 *
 * Two layers:
 *   1. in-process @electerm/ssh2 servers pinned to one algorithm set each
 *      (no external dependency, always runs)
 *   2. the real OpenSSH Docker fixture in src/test/fixtures/legacy-ssh, which covers
 *      what the ssh2 server cannot serve (ssh2 has no group-exchange server
 *      side) and a full "old device" sshd_config. Self-skips without docker.
 *
 * Setup for layer 2:
 *   docker build -t electerm-ssh-algorithms src/test/fixtures/legacy-ssh
 *
 * Run: node --test src/test/integration/session-ssh-legacy-alg.spec.js
 */

process.env.NODE_ENV = 'development'

const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')

// Required FIRST: ssh2-alg patches crypto.createDiffieHellman(Group) for the
// DH groups, and ssh2 captures those function references when its protocol
// modules load. Loading ssh2 before ssh2-alg would test a different setup than
// the app runs.
const { algDefault } = require('../../app/server/ssh2-alg')
const { session } = require('../../app/server/session-ssh')
const { testTerm } = require('../../app/server/session-api')
const { Client } = require('@electerm/ssh2')
const {
  SUPPORTED_KEX,
  SUPPORTED_SERVER_HOST_KEY,
  SUPPORTED_CIPHER,
  SUPPORTED_MAC,
  SUPPORTED_COMPRESSION
} = require('@electerm/ssh2/lib/protocol/constants.js')

const {
  startTestSshServer,
  stopTestSshServer,
  TEST_USERNAME,
  TEST_PASSWORD
} = require('./lib/ssh-test-server')
const { createTrustingWs } = require('./lib/ssh-session-harness')

// The app writes trusted host keys to ~/.ssh/known_hosts — point HOME at a
// throwaway dir so a test run never touches the developer's real file
const dockerEnv = { ...process.env }
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-legacy-alg-'))
process.env.USERPROFILE = process.env.HOME

// the docker CLI resolves its context from $HOME, so it must keep the real one
function docker (...args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
    env: dockerEnv
  }).trim()
}

const RIG_IMAGE = 'electerm-ssh-algorithms'
const RIG_GROUP1 = 2201
const RIG_GROUP14 = 2202
const RIG_GEX = 2203
const RIG_OLD_DEVICE = 2204
const RIG_MIXED = 2205

// ─────────────────────────────────────────────────────────────────────────────
// session() harness
// ─────────────────────────────────────────────────────────────────────────────

// createTrustingWs() answers the host-key confirmation with "trust" — the
// throwaway HOME has an empty known_hosts, so every test server is unknown.

function connect (port, options = {}) {
  const {
    username = TEST_USERNAME,
    password = TEST_PASSWORD,
    enableSsh = false,
    initOptions = {}
  } = options
  return session({
    host: '127.0.0.1',
    port,
    username,
    password,
    useSshAgent: false,
    enableSsh,
    readyTimeout: 10000,
    cols: 80,
    rows: 24,
    ...initOptions
  }, createTrustingWs())
}

/**
 * The negotiated algorithm set lives in ssh2 internals (there is no public
 * API for it); `_kex.negotiated` is what ssh2's own handshake code fills in.
 */
function negotiated (termOrConn) {
  const conn = termOrConn && termOrConn.conn ? termOrConn.conn : termOrConn
  return (conn && conn._protocol && conn._protocol._kex
    ? conn._protocol._kex.negotiated
    : undefined) || {}
}

/**
 * Write a command to the session and resolve with everything the shell sent
 * back once `pattern` shows up (or with a timeout).
 * @param {object} term
 * @param {RegExp} pattern
 * @param {string} command
 * @param {number} timeout
 * @returns {Promise<string>}
 */
function waitForData (term, pattern, command, timeout = 8000) {
  return new Promise((resolve) => {
    let buf = ''
    term.on('data', (d) => {
      buf += d.toString()
      if (pattern.test(buf)) {
        resolve(buf)
      }
    })
    setTimeout(() => resolve(buf), timeout)
    term.write(`${command}\n`)
  })
}

function closeSession (term) {
  term.kill()
}

// ─────────────────────────────────────────────────────────────────────────────
// layer 1 — in-process ssh2 server, pinned algorithm sets
// ─────────────────────────────────────────────────────────────────────────────

describe('legacy ssh algorithms — in-process server', () => {
  let server
  let connections

  after(async () => {
    if (server) await stopTestSshServer(server)
  })

  async function startPinned (algorithms) {
    if (server) await stopTestSshServer(server)
    server = await startTestSshServer({ port: 0, algorithms })
    // ssh2 emits connection after the identification string, before negotiation.
    connections = 0
    server.on('connection', () => { connections++ })
    return server.address().port
  }

  test('every algorithm list only contains names this ssh2 build implements', () => {
    const lists = [
      ['kex', algDefault().kex, SUPPORTED_KEX],
      ['hmac', algDefault().hmac, SUPPORTED_MAC],
      ['compress', algDefault().compress, SUPPORTED_COMPRESSION],
      ['cipher', algDefault().cipher, SUPPORTED_CIPHER],
      ['serverHostKey', algDefault().serverHostKey, SUPPORTED_SERVER_HOST_KEY]
    ]
    for (const [name, list, supported] of lists) {
      const unsupported = list.filter(a => !supported.includes(a))
      assert.deepEqual(
        unsupported, [],
        `${name} list contains algorithm(s) ssh2 rejects: ${unsupported}`
      )
    }
    assert.ok(algDefault().kex.includes('diffie-hellman-group1-sha1'))
    assert.ok(algDefault().kex.includes('diffie-hellman-group14-sha1'))
    assert.ok(algDefault().kex.includes('diffie-hellman-group-exchange-sha1'))
  })

  const hybridKex = [
    'mlkem768x25519-sha256',
    'sntrup761x25519-sha512',
    'sntrup761x25519-sha512@openssh.com'
  ].filter(name => SUPPORTED_KEX.includes(name))

  for (const [i, expected] of hybridKex.entries()) {
    test(`prefers ${expected} when the server also offers classical KEX`, async () => {
      const kex = ['curve25519-sha256', ...hybridKex.slice(i).reverse()]
      const term = await connect(await startPinned({ kex }))
      try {
        assert.equal(negotiated(term).kex, expected)
      } finally {
        closeSession(term)
      }
    })
  }

  test('the fixture really is pinned: a modern-only client cannot negotiate', async () => {
    // control test — proves the assertions below are not vacuous
    const port = await startPinned({ kex: ['diffie-hellman-group1-sha1'] })
    const err = await new Promise((resolve) => {
      const conn = new Client()
      const timer = setTimeout(() => {
        conn.end()
        resolve(new Error('client timed out'))
      }, 8000)
      conn.on('ready', () => {
        clearTimeout(timer)
        conn.end()
        resolve(new Error('unexpectedly connected'))
      })
      conn.on('error', (e) => {
        clearTimeout(timer)
        resolve(e)
      })
      // ssh2's own default list: no sha1 kex at all
      conn.connect({
        host: '127.0.0.1',
        port,
        username: TEST_USERNAME,
        password: TEST_PASSWORD,
        readyTimeout: 8000,
        keepaliveInterval: 0,
        algorithms: { kex: algDefault().kex.filter(k => !k.endsWith('-sha1')) }
      })
    })
    assert.match(err.message, /no matching key exchange algorithm/)
  })

  test('connects to a server offering only diffie-hellman-group1-sha1', async () => {
    const port = await startPinned({
      kex: ['diffie-hellman-group1-sha1'],
      cipher: ['aes128-ctr'],
      hmac: ['hmac-sha2-256']
    })
    const term = await connect(port)
    try {
      assert.equal(negotiated(term).kex, 'diffie-hellman-group1-sha1')
    } finally {
      closeSession(term)
    }
  })

  test('connects to a server offering only diffie-hellman-group14-sha1', async () => {
    const port = await startPinned({
      kex: ['diffie-hellman-group14-sha1'],
      cipher: ['aes128-ctr'],
      hmac: ['hmac-sha2-256']
    })
    const term = await connect(port)
    try {
      assert.equal(negotiated(term).kex, 'diffie-hellman-group14-sha1')
    } finally {
      closeSession(term)
    }
  })

  test('negotiates CBC and hmac-sha1 on the first connection to an old device', async () => {
    const port = await startPinned({
      kex: ['diffie-hellman-group14-sha1'],
      cipher: ['aes128-cbc'],
      hmac: ['hmac-sha1']
    })
    const term = await connect(port)
    try {
      const alg = negotiated(term)
      assert.equal(alg.kex, 'diffie-hellman-group14-sha1')
      assert.equal(alg.cs.cipher, 'aes128-cbc')
      assert.equal(alg.cs.mac, 'hmac-sha1')
      assert.equal(connections, 1)
    } finally {
      closeSession(term)
    }
  })

  test('connects directly to a Blowfish-only server when the runtime supports it', async t => {
    if (!SUPPORTED_CIPHER.includes('blowfish-cbc')) return t.skip('runtime does not offer Blowfish')
    const port = await startPinned({ cipher: ['blowfish-cbc'] })
    const term = await connect(port)
    try {
      assert.equal(connections, 1)
      const alg = negotiated(term)
      assert.equal(alg.cs.cipher, 'blowfish-cbc')
      assert.equal(alg.sc.cipher, 'blowfish-cbc')
    } finally {
      closeSession(term)
    }
  })

  test('automatic CBC negotiation preserves explicit KEX, MAC and cipher restrictions', async () => {
    const port = await startPinned({
      kex: ['curve25519-sha256', 'diffie-hellman-group14-sha1'],
      cipher: ['aes128-cbc'],
      hmac: ['hmac-sha2-256', 'hmac-sha1']
    })
    const term = await connect(port, {
      initOptions: {
        kex: ['diffie-hellman-group14-sha1', 'curve25519-sha256'],
        hmac: ['hmac-sha1', 'hmac-sha2-256']
      }
    })
    try {
      assert.equal(connections, 1)
      const alg = negotiated(term)
      assert.equal(alg.kex, 'diffie-hellman-group14-sha1')
      assert.equal(alg.cs.mac, 'hmac-sha1')
    } finally {
      closeSession(term)
    }

    await assert.rejects(connect(port, { initOptions: { cipher: ['aes128-ctr'] } }), /no matching .* cipher\. Server offered: aes128-cbc$/)
    assert.equal(connections, 2)
  })

  test('a restricted host key fails once with the server offer for that category', async () => {
    const port = await startPinned({ serverHostKey: ['ssh-ed25519'] })
    await assert.rejects(connect(port, { initOptions: { serverHostKey: ['ssh-rsa'] } }),
      /no matching host key format\. Server offered: ssh-ed25519$/)
    assert.equal(connections, 1)
  })

  test('the bookmark connection test reports the mismatch without retrying', async () => {
    const port = await startPinned({ cipher: ['aes128-cbc'] })
    const bookmark = {
      type: 'ssh', host: '127.0.0.1', port, username: TEST_USERNAME, password: TEST_PASSWORD, useSshAgent: false
    }
    await assert.rejects(testTerm({ ...bookmark, cipher: ['aes128-ctr'] }, createTrustingWs()),
      /no matching .* cipher\. Server offered: aes128-cbc$/)
    assert.equal(connections, 1)
    assert.equal(await testTerm(bookmark, createTrustingWs()), true)
    assert.equal(connections, 2)
  })

  test('prefers CTR over CBC by default and honors the reverse bookmark order', async () => {
    const cipher = ['aes128-cbc', 'aes128-ctr']
    const port = await startPinned({ cipher })
    for (const [initOptions, expected] of [[{}, 'aes128-ctr'], [{ cipher }, 'aes128-cbc']]) {
      const term = await connect(port, { initOptions })
      try {
        const { cs, sc } = negotiated(term)
        assert.equal(cs.cipher, expected)
        assert.equal(sc.cipher, expected)
      } finally {
        closeSession(term)
      }
    }
    assert.equal(connections, 2)
  })

  test('a modern jump host and a CBC-only destination negotiate independently', async t => {
    const port = await startPinned({ cipher: ['aes128-cbc'] })
    const jump = await startTestSshServer({ port: 0, algorithms: { cipher: ['aes128-ctr'] } })
    t.after(() => stopTestSshServer(jump))
    jump.on('connection', client => {
      client.on('tcpip', accept => server.injectSocket(accept()))
    })
    const hop = { host: '127.0.0.1', port: jump.address().port, username: TEST_USERNAME, password: TEST_PASSWORD }
    const route = { hasHopping: true, connectionHoppings: [hop] }
    for (const initOptions of [route, { ...route, cipher: ['aes128-cbc'] }]) {
      const term = await connect(port, { initOptions })
      try {
        assert.equal(negotiated(term.conns[0]).cs.cipher, 'aes128-ctr')
        assert.equal(negotiated(term).cs.cipher, 'aes128-cbc')
      } finally {
        closeSession(term)
      }
    }
    const restrictedHop = { ...hop, cipher: ['aes128-cbc'] }
    await assert.rejects(connect(port, { initOptions: { ...route, connectionHoppings: [restrictedHop] } }),
      /no matching .* cipher\. Server offered: aes128-ctr$/)
    assert.equal(connections, 2)
  })

  test('runs a shell over a legacy connection', async () => {
    const port = await startPinned({
      kex: ['diffie-hellman-group1-sha1'],
      cipher: ['3des-cbc'],
      hmac: ['hmac-md5']
    })
    const term = await connect(port, { enableSsh: true })
    try {
      assert.equal(negotiated(term).kex, 'diffie-hellman-group1-sha1')
      // the uppercase output can not come from the echo of the typed command,
      // so matching it proves the command really ran on the legacy connection
      const out = await waitForData(
        term,
        /LEGACY-SHELL-OK/,
        'echo legacy-shell-ok | tr a-z A-Z'
      )
      assert.match(out, /LEGACY-SHELL-OK/)
    } finally {
      closeSession(term)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// layer 2 — real OpenSSH docker rig, pinned per-port sshd profiles
// ─────────────────────────────────────────────────────────────────────────────

describe('legacy ssh algorithms — real OpenSSH rig (docker)', () => {
  let container
  let ports

  function connectRig (profile, options = {}) {
    const port = Number(ports[`${profile}/tcp`][0].HostPort)
    return connect(port, { username: 'tester', password: 'tester', ...options })
  }

  before(async () => {
    try {
      docker('image', 'inspect', RIG_IMAGE)
    } catch {
      console.log(`To run the OpenSSH tests: docker build -t ${RIG_IMAGE} src/test/fixtures/legacy-ssh`)
      return
    }
    const profiles = [RIG_GROUP1, RIG_GROUP14, RIG_GEX, RIG_OLD_DEVICE, RIG_MIXED]
    const publish = profiles.flatMap(port => ['-p', `127.0.0.1::${port}`])
    container = docker('run', '-d', '--rm', ...publish, RIG_IMAGE)
    const deadline = Date.now() + 30000
    while (true) {
      try {
        docker('exec', container, 'test', '-s', `/tmp/sshd-${RIG_MIXED}.pid`)
        break
      } catch (err) {
        if (Date.now() >= deadline) throw err
        await delay(100)
      }
    }
    ports = JSON.parse(docker('inspect', '-f', '{{json .NetworkSettings.Ports}}', container))
  })

  after(() => {
    if (container) docker('rm', '-f', container)
  })

  test('a round-tripped bookmark controls all four negotiated algorithms and opens a shell', async t => {
    if (!ports) return t.skip('docker rig not available')
    const { buildBookmarkExportPayload } = await import('../../client/common/bookmark-export-filter.js')
    const { default: parseBookmarkImport } = await import('../../client/common/parse-bookmark-import.js')
    const algorithms = {
      kex: ['diffie-hellman-group14-sha1', 'curve25519-sha256'],
      serverHostKey: ['ssh-rsa', 'rsa-sha2-512'],
      cipher: ['aes256-ctr', 'aes128-ctr'],
      hmac: ['hmac-sha1', 'hmac-sha2-256']
    }
    for (const reverse of [false, true]) {
      const bookmark = { id: 'router', host: '127.0.0.1' }
      for (const [name, list] of Object.entries(algorithms)) {
        bookmark[name] = reverse ? [...list].reverse() : list
      }
      const exported = buildBookmarkExportPayload([bookmark], [], [bookmark.id])
      const { bookmarks: [imported] } = parseBookmarkImport(JSON.parse(JSON.stringify(exported)))
      const term = await connectRig(RIG_MIXED, { enableSsh: true, initOptions: imported })
      try {
        const alg = negotiated(term)
        assert.equal(alg.kex, bookmark.kex[0])
        assert.equal(alg.serverHostKey, bookmark.serverHostKey[0])
        for (const direction of [alg.cs, alg.sc]) {
          assert.equal(direction.cipher, bookmark.cipher[0])
          assert.equal(direction.mac, bookmark.hmac[0])
        }
        assert.match(await waitForData(term, /Linux/, 'uname -s'), /Linux/)
      } finally {
        closeSession(term)
      }
    }
  })

  test('connects to sshd pinned to diffie-hellman-group1-sha1 + CBC', async (t) => {
    if (!ports) {
      return t.skip('docker rig not available')
    }
    const term = await connectRig(RIG_GROUP1)
    try {
      const alg = negotiated(term)
      assert.equal(alg.kex, 'diffie-hellman-group1-sha1')
      assert.equal(alg.serverHostKey, 'ssh-rsa')
      assert.equal(alg.cs.cipher, 'aes128-cbc')
      assert.equal(alg.cs.mac, 'hmac-sha1')
    } finally {
      closeSession(term)
    }
  })

  test('connects to sshd pinned to diffie-hellman-group14-sha1', async (t) => {
    if (!ports) {
      return t.skip('docker rig not available')
    }
    const term = await connectRig(RIG_GROUP14)
    try {
      assert.equal(negotiated(term).kex, 'diffie-hellman-group14-sha1')
    } finally {
      closeSession(term)
    }
  })

  test('connects to sshd pinned to diffie-hellman-group-exchange-sha1', async (t) => {
    if (!ports) {
      return t.skip('docker rig not available')
    }
    const term = await connectRig(RIG_GEX)
    try {
      assert.equal(negotiated(term).kex, 'diffie-hellman-group-exchange-sha1')
    } finally {
      closeSession(term)
    }
  })

  test('runs a shell on the old-device profile (legacy kex + CBC + hmac-sha1 + ssh-rsa)', async (t) => {
    if (!ports) {
      return t.skip('docker rig not available')
    }
    const term = await connectRig(RIG_OLD_DEVICE, { enableSsh: true })
    try {
      const alg = negotiated(term)
      assert.ok(
        alg.kex.startsWith('diffie-hellman-group'),
        `expected a legacy group kex, got ${alg.kex}`
      )
      assert.equal(alg.serverHostKey, 'ssh-rsa')
      assert.equal(alg.cs.cipher, 'aes128-cbc')
      assert.equal(alg.cs.mac, 'hmac-sha1')
      // "Linux" can only come from the remote `uname -s` output (the echoed
      // command line does not contain it), and it arrives after the marker
      const out = await waitForData(
        term,
        /Linux/,
        'echo legacy-shell-ok | tr a-z A-Z; uname -s',
        10000
      )
      assert.match(out, /LEGACY-SHELL-OK/)
      assert.match(out, /Linux/)
    } finally {
      closeSession(term)
    }
  })
})
