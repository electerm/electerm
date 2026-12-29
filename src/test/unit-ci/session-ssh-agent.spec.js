/**
 * SSH agent integration tests.
 *
 * These tests confirm that SSH agent authentication continues to work
 * correctly across the following scenarios that are NOT covered by the
 * existing session-ssh.spec.js suite:
 *
 *  1. Agent when sshKeysPath contains NON-matching key files.
 *     The createAuthHandler isMethodAllowed fix (commit f05ef847) makes the
 *     agent method eligible whenever the server advertises "publickey".  A
 *     regression to that fix would cause all agent logins to fail silently
 *     whenever the user has any key files on disk.
 *
 *  2. Agent discovered via process.env.SSH_AUTH_SOCK (no explicit sshAgent
 *     option).  The existing tests always pass sshAgent explicitly; this
 *     covers the implicit path used by most desktop setups.
 *
 *  3. exports.test() (connection probe) with SSH agent.
 *     Before commit a357c4a3 the ws object was not forwarded to the probe,
 *     so the host-key verification prompt (added in 409f3291) would wait
 *     forever when connecting to a new host.
 *
 * All tests mock the electron environment and run exclusively with Node.js
 * built-ins + the packages already bundled with electerm.
 */

process.env.NODE_ENV = 'development'

const { describe, test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { createServer } = require('node:net')
const { spawnSync } = require('node:child_process')
const { Server, utils } = require('@electerm/ssh2')
const { session, test: sshTest } = require('../../../src/app/server/session-ssh')

// ─── constants ────────────────────────────────────────────────────────────────

const USERNAME = 'agent-tester'

// A fresh server host key for every test run.
const HOST_KEY = utils.generateKeyPairSync('ed25519', {
  comment: 'electerm-agent-test-host'
})

// ─── helpers ──────────────────────────────────────────────────────────────────

function parseKey (key) {
  let parsed = utils.parseKey(key)
  if (Array.isArray(parsed)) parsed = parsed[0]
  if (parsed instanceof Error) throw parsed
  return parsed
}

function sshString (value) {
  const bytes = Buffer.from(value)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([length, bytes])
}

async function pickerAgent (t, onRequest) {
  const socket = process.platform === 'win32'
    ? '\\\\.\\pipe\\electerm-picker-' + process.pid
    : path.join(os.tmpdir(), 'picker-' + process.pid + '.sock')
  const server = createServer(stream => stream.once('data', () => onRequest(stream)))
  server.listen(socket)
  await once(server, 'listening')
  t.after(() => server.close())
  return socket
}

function runCommand (command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${result.status}: ${result.stderr || result.stdout}`
    )
  }
  return result.stdout
}

function generateKey ({ dir, name, type = 'ed25519', passphrase = '', bits }) {
  const keyPath = path.join(dir, name)
  const args = ['-q', '-t', type]
  if (bits) args.push('-b', String(bits))
  args.push('-N', passphrase, '-f', keyPath, '-C', `electerm-${name}`)
  runCommand('ssh-keygen', args)
  return {
    keyPath,
    privateKey: fs.readFileSync(keyPath, 'utf8'),
    publicKey: fs.readFileSync(`${keyPath}.pub`, 'utf8')
  }
}

// ssh-config-loader 1.x embedded a single key without identityFiles or
// identitiesOnly. Keep that saved format independent of the installed loader.
function legacyInlineBookmark (privateKey) {
  return { type: 'ssh', authType: 'privateKey', privateKey }
}

/**
 * Start ssh-agent on a unique socket and load the given key into it.
 * Returns { env, kill }.
 */
function startAgent (keyPath) {
  // Use a socket path that is predictable enough for debugging but unique.
  const socketPath = path.join(
    os.tmpdir(),
    `ea-agent-${process.pid}-${Date.now()}.sock`
  )
  const output = runCommand('ssh-agent', ['-a', socketPath, '-s'])
  const sockMatch = output.match(/SSH_AUTH_SOCK=([^;]+)/)
  const pidMatch = output.match(/SSH_AGENT_PID=([^;]+)/)
  if (!sockMatch || !pidMatch) {
    throw new Error(`Cannot parse ssh-agent output:\n${output}`)
  }
  const env = {
    ...process.env,
    SSH_AUTH_SOCK: sockMatch[1],
    SSH_AGENT_PID: pidMatch[1]
  }
  if (keyPath) {
    runCommand('ssh-add', [keyPath], { env })
  }
  return {
    env,
    kill () {
      try { runCommand('ssh-agent', ['-k'], { env }) } catch (_) { /* ignore */ }
    }
  }
}

/**
 * Start a minimal SSH server that only accepts publickey auth for USERNAME
 * using the provided public-key string.
 *
 * Returns { port, close }.
 */
async function startServer (allowedPublicKey, { debug = false, onAuth = () => {}, users = [USERNAME], forwardPort, acceptedPassword, firstPassword, secondPassword, secondKey, alternateKey, keyboardPassword, certificate, methods = ['publickey'] } = {}) {
  const clients = new Set()
  const server = new Server({ hostKeys: [HOST_KEY.private] }, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('end', () => clients.delete(client))

    let keyAccepted = false
    let passwordAccepted = false
    client.on('authentication', (ctx) => {
      onAuth(ctx)
      if (acceptedPassword && ctx.method === 'password' && ctx.password === acceptedPassword) return ctx.accept()
      if (keyboardPassword && ctx.method === 'keyboard-interactive') {
        return ctx.prompt([{ prompt: 'Password:', echo: false }], answers => {
          if (answers[0] === keyboardPassword) ctx.accept()
          else ctx.reject(methods)
        })
      }
      if (firstPassword && !passwordAccepted) {
        if (ctx.method === 'password' && ctx.password === firstPassword) {
          passwordAccepted = true
          return ctx.reject(['publickey'], true)
        }
        return ctx.reject(['password'])
      }
      if (keyAccepted && ctx.method === 'password' && ctx.password === secondPassword) return ctx.accept()
      if (debug) {
        console.log('[server] auth method:', ctx.method, 'user:', ctx.username)
      }
      if (ctx.method === 'none') {
        return ctx.reject(methods)
      }
      const expectedKey = (keyAccepted && secondKey) ||
        (alternateKey && ctx.key?.data.equals(parseKey(alternateKey).getPublicSSH()) && alternateKey) || allowedPublicKey
      if (
        ctx.method === 'publickey' &&
        users.includes(ctx.username) &&
        ctx.key.data.equals(certificate || parseKey(expectedKey).getPublicSSH())
      ) {
        if (ctx.signature) {
          let signature = ctx.signature
          if (certificate && !ctx.key.algo.startsWith('ssh-mldsa44-ed25519-cert')) {
            // ssh2 unwraps composite certificate signatures. Other certificate
            // types still include the inner algorithm and length fields.
            const type = ctx.key.algo.replace('-cert-v01@openssh.com', '')
            const offset = 4 + type.length
            if (signature.readUInt32BE(0) !== type.length || signature.toString('ascii', 4, offset) !== type ||
                signature.readUInt32BE(offset) !== signature.length - offset - 4) return ctx.reject(methods)
            signature = signature.subarray(offset + 4)
          }
          const hash = certificate && /^rsa-sha2-(256|512)-cert-/.exec(ctx.key.algo)
          if (parseKey(expectedKey).verify(ctx.blob, signature, hash ? 'sha' + hash[1] : ctx.hashAlgo) !== true) return ctx.reject(methods)
        }
        if (ctx.signature && secondKey && !keyAccepted) {
          keyAccepted = true
          return ctx.reject(['publickey'], true)
        }
        if (ctx.signature && secondPassword) {
          keyAccepted = true
          return ctx.reject(['password'], true)
        }
        if (debug) console.log('[server] accepted publickey auth')
        return ctx.accept()
      }
      // reject but keep publickey in the advertised list so the client can
      // try the ssh agent after failing with a file key
      return ctx.reject(methods)
    })

    client.on('ready', () => {
      if (forwardPort) {
        client.on('tcpip', (accept, reject, info) => {
          if (info.destIP !== '127.0.0.1' || info.destPort !== forwardPort) return reject()
          const socket = require('node:net').connect(forwardPort, '127.0.0.1')
          const channel = accept()
          channel.pipe(socket).pipe(channel)
          channel.on('close', () => socket.destroy())
        })
      }
      client.on('session', (accept) => {
        const sess = accept()
        sess.on('env', (accept) => accept())
        sess.on('pty', (accept) => accept())
        sess.on('shell', (accept) => {
          const stream = accept()
          stream.write('electerm-agent-test ready\n')
        })
      })
    })
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  if (debug) console.log('[server] listening on port', port)

  return {
    port,
    async close () {
      for (const c of clients) c.end()
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      })
    }
  }
}

/**
 * Minimal ws mock that automatically trusts unknown host keys.
 * Any non-confirm interactive prompt rejects with an error so tests fail
 * loudly if an unexpected prompt appears.
 */
function makeWs ({ answers = [], debug = false, onPrompt = () => {} } = {}) {
  let pendingOptions = null
  return {
    s (payload) {
      if (payload?.action !== 'session-interactive') return
      pendingOptions = payload.options
      if (pendingOptions.mode !== 'confirm') onPrompt(pendingOptions)
      if (debug) {
        console.log('[ws] session-interactive', JSON.stringify({
          mode: payload.options?.mode,
          name: payload.options?.name,
          prompts: (payload.options?.prompts || []).map(p => p.prompt)
        }))
      }
    },
    once (handler) {
      const opts = pendingOptions
      queueMicrotask(() => {
        if (opts?.mode === 'confirm') {
          // Auto-trust the host key
          if (debug) console.log('[ws] auto-trusting host key')
          handler({ results: ['trust'] })
        } else {
          handler({ results: answers.length ? [answers.shift()] : [] })
        }
      })
    },
    close () {}
  }
}

function setEnv (name, value) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

// ─── fixture management ────────────────────────────────────────────────────────

describe('SSH agent auth', () => {
  let tmpDir
  let savedEnv

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-agent-test-'))

    savedEnv = {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
      SSH_AGENT_PID: process.env.SSH_AGENT_PID,
      sshKeysPath: process.env.sshKeysPath
    }

    const homeDir = path.join(tmpDir, 'home')
    const sshKeysDir = path.join(tmpDir, 'ssh-keys')
    fs.mkdirSync(homeDir, { recursive: true })
    fs.mkdirSync(sshKeysDir, { recursive: true })

    setEnv('HOME', homeDir)
    setEnv('USERPROFILE', homeDir)
    setEnv('SSH_AUTH_SOCK', undefined)
    setEnv('SSH_AGENT_PID', undefined)
    setEnv('sshKeysPath', sshKeysDir)
  })

  afterEach(() => {
    setEnv('HOME', savedEnv.HOME)
    setEnv('USERPROFILE', savedEnv.USERPROFILE)
    setEnv('SSH_AUTH_SOCK', savedEnv.SSH_AUTH_SOCK)
    setEnv('SSH_AGENT_PID', savedEnv.SSH_AGENT_PID)
    setEnv('sshKeysPath', savedEnv.sshKeysPath)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  // ── test 1 ─────────────────────────────────────────────────────────────────
  test(
    'agent auth succeeds even when sshKeysPath contains non-matching key files',
    async (t) => {
      // This is the primary regression test for the isMethodAllowed fix
      // (commit f05ef847).  Without that fix the auth handler would return
      // false as soon as the key-file publickey attempt failed, because
      // "agent" is not literally in the server's ["publickey"] allow-list,
      // and the connection would be rejected with "All configured
      // authentication methods failed" before the agent was ever tried.

      let agent
      try {
        agent = startAgent() // start without a key first – we load it below
      } catch (err) {
        if (err.code === 'ENOENT') {
          t.skip('ssh-agent / ssh-keygen not available')
          return
        }
        throw err
      }

      const sshKeysDir = process.env.sshKeysPath

      t.after(() => agent.kill())
      // Generate the key the server will accept and load it into the agent.
      const agentKey = generateKey({ dir: tmpDir, name: 'agent-key' })
      runCommand('ssh-add', [agentKey.keyPath], { env: agent.env })

      // Trying this key would require an unexpected passphrase prompt.
      generateKey({ dir: sshKeysDir, name: 'wrong-key', passphrase: 'test passphrase' })

      setEnv('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
      setEnv('SSH_AGENT_PID', agent.env.SSH_AGENT_PID)

      const server = await startServer(agentKey.publicKey, { debug: true })
      const prompts = []
      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          sshAgent: agent.env.SSH_AUTH_SOCK,
          useSshAgent: true,
          enableSsh: false,
          readyTimeout: 10000,
          debug: true // enables ssh2 protocol debug output
        }, makeWs({ onPrompt: prompt => prompts.push(prompt) }))

        // If we reach here the agent key was accepted.
        assert.deepEqual(prompts, [])
        assert.ok(term, 'session should resolve when agent auth succeeds')
      } finally {
        term?.kill()
        await server.close()
      }
    }
  )

  test('resolves OpenSSH IdentityAgent settings at connection time', () => {
    const { buildConnectOptions } = require('../../app/server/session-ssh/options')
    setEnv('SSH_AUTH_SOCK', path.join(tmpDir, 'agent'))
    for (const sshAgent of ['SSH_AUTH_SOCK', '$SSH_AUTH_SOCK', '$' + '{SSH_AUTH_SOCK}']) {
      assert.equal(buildConnectOptions({ sshAgent }).agent, process.env.SSH_AUTH_SOCK)
    }
    assert.equal(buildConnectOptions({ sshAgent: '~/.ssh/agent' }).agent, path.join(os.homedir(), '.ssh', 'agent'))
    assert.equal(buildConnectOptions({ sshAgent: 'none' }).agent, undefined)
  })

  test('a selected agent fingerprint signs without a local private key', async t => {
    const { listAgentIdentities } = require('../../app/lib/ssh-smart-card')
    const signer = generateKey({ dir: tmpDir, name: 'card', type: 'ecdsa', bits: 256 })
    const agent = startAgent(signer.keyPath)
    t.after(() => agent.kill())
    fs.unlinkSync(signer.keyPath)
    const sshAgent = agent.env.SSH_AUTH_SOCK
    const result = await listAgentIdentities(sshAgent)
    assert.equal(result.canManage, false)
    const fingerprint = runCommand('ssh-keygen', ['-lf', signer.keyPath + '.pub']).split(' ')[1]
    assert.deepEqual(result.identities, [{ type: 'ecdsa-sha2-nistp256', comment: 'electerm-card', fingerprint }])
    setEnv('SSH_AUTH_SOCK', sshAgent)
    assert.equal((await listAgentIdentities('$SSH_AUTH_SOCK')).canManage, process.platform !== 'win32')
    const server = await startServer(signer.publicKey)
    t.after(() => server.close())
    const term = await session({
      host: '127.0.0.1', username: USERNAME, port: server.port, agentIdentity: fingerprint, enableSsh: false
    }, makeWs())
    term.kill()
  })

  test('the picker closes an unresponsive agent at the request deadline', { timeout: 5000 }, async t => {
    const { listAgentIdentities } = require('../../app/lib/ssh-smart-card')
    const { promise, resolve } = Promise.withResolvers()
    let socket
    if (process.platform === 'win32') {
      // A Cygwin bridge can stall before ssh2 hands back its stream.
      const server = createServer(stream => stream.once('data', () => resolve(stream)))
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      t.after(() => server.close())
      socket = path.join(tmpDir, 'cygwin.sock')
      fs.writeFileSync(socket, '!<socket >' + server.address().port + ' s 00000000-00000000-00000000-00000000')
    } else {
      socket = await pickerAgent(t, resolve)
    }
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const listing = listAgentIdentities(socket)
    const stream = await Promise.race([promise, listing])
    const closed = once(stream, 'close')
    t.mock.timers.tick(10000)
    await assert.rejects(listing, /SSH agent timed out/)
    await closed
  })

  test('provider management requires the desktop agent and an explicit library selection', async t => {
    const { changeProvider } = require('../../app/lib/ssh-smart-card')
    const choose = t.mock.fn(async () => undefined)
    await assert.rejects(changeProvider(choose, 'load'), /local OpenSSH agent/)
    if (process.platform === 'win32') return
    setEnv('SSH_AUTH_SOCK', path.join(tmpDir, 'missing.sock'))
    await assert.rejects(changeProvider(choose, 'load', 'bad\npin'), /Invalid PIN/)
    await assert.rejects(changeProvider(choose, 'other'), /Unknown PKCS/)
    assert.equal(choose.mock.callCount(), 0)
    assert.equal(await changeProvider(choose, 'load'), false)
    await assert.rejects(changeProvider(async () => 'relative.so', 'load'), /absolute/)
  })

  test('imports a CertificateFile with a default signing identity', async t => {
    const sshDir = path.join(os.homedir(), '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    const signer = generateKey({ dir: sshDir, name: 'id_ed25519' })
    const ca = generateKey({ dir: tmpDir, name: 'ca' })
    runCommand('ssh-keygen', ['-s', ca.keyPath, '-I', 'fixture', signer.keyPath + '.pub'])
    const certificatePath = signer.keyPath + '-cert.pub'
    const configPath = path.join(tmpDir, 'cert-config')
    fs.writeFileSync(configPath, ['Host example', '  IdentitiesOnly yes', '  CertificateFile ' + certificatePath].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const certificate = Buffer.from(fs.readFileSync(certificatePath, 'utf8').split(/\s+/)[1], 'base64')
    const server = await startServer(signer.publicKey, { certificate })
    t.after(() => server.close())
    setEnv('sshKeysPath', sshDir)
    for (const credentials of [bookmark, { certificatePath }]) {
      const term = await session({
        ...credentials, host: '127.0.0.1', username: USERNAME, port: server.port, useSshAgent: false, enableSsh: false
      }, makeWs())
      term.kill()
    }
  })

  test('offers each imported certificate with its signer in declaration order', async t => {
    const signer = generateKey({ dir: tmpDir, name: 'signer' })
    const other = generateKey({ dir: tmpDir, name: 'other' })
    const ca = generateKey({ dir: tmpDir, name: 'ca' })
    const agent = startAgent(signer.keyPath)
    t.after(() => agent.kill())
    const files = [other, signer, signer].map((subject, i) => {
      runCommand('ssh-keygen', ['-s', ca.keyPath, '-I', String(i), subject.keyPath + '.pub'])
      const file = path.join(tmpDir, 'cert-' + i + '.pub')
      fs.renameSync(subject.keyPath + '-cert.pub', file)
      return file
    })
    const certificates = files.map(file => Buffer.from(fs.readFileSync(file, 'utf8').split(/\s+/)[1], 'base64'))
    const configPath = path.join(tmpDir, 'certificate-list')
    fs.writeFileSync(configPath, [
      'Host target', '  IdentitiesOnly yes', '  IdentityFile ' + signer.keyPath,
      ...files.map(file => '  CertificateFile ' + file)
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const offers = []
    const server = await startServer(signer.publicKey, {
      certificate: certificates[2],
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, enableSsh: false }
    for (const credentials of [
      { ...bookmark, useSshAgent: false },
      { privateKey: signer.privateKey, certificate: bookmark.certificate, useSshAgent: false },
      { ...bookmark, sshAgent: agent.env.SSH_AUTH_SOCK }
    ]) {
      if (credentials.sshAgent) fs.unlinkSync(signer.keyPath)
      offers.length = 0
      const term = await session({ ...credentials, ...base }, makeWs())
      term.kill()
      assert.deepEqual(offers, certificates.slice(1))
    }
  })

  for (const [type, certType] of [
    ['ssh-mldsa44-ed25519', 'ssh-mldsa44-ed25519-cert'],
    ['ssh-mldsa44-ed25519@openssh.com', 'ssh-mldsa44-ed25519-cert-v01@openssh.com']
  ]) {
    test('uses the matching ' + certType + ' with files and agent signers', async t => {
      const { supported } = require('../../app/server/ssh2-supported')
      if (!supported.serverHostKey.includes(type)) return t.skip('ML-DSA-44 unavailable')
      const { generateSshKeyPair } = require('../../app/common/ssh-keygen')
      const signer = await generateSshKeyPair({
        dir: process.env.sshKeysPath, type: type.slice(4), passphrase: 'secret'
      })
      const key = utils.parseKey(signer.privateKey, 'secret')
      const ca = parseKey(utils.generateKeyPairSync('ed25519').private)
      // Issue both certificate formats even when the installed ssh-keygen
      // only knows one of the two wire names.
      const body = Buffer.concat([
        sshString(certType), sshString(Buffer.alloc(32)),
        key.getPublicSSH().subarray(4 + type.length),
        Buffer.alloc(8), Buffer.from([0, 0, 0, 1]),
        sshString('fixture'), sshString(sshString(USERNAME)),
        Buffer.alloc(8), Buffer.alloc(8, 255),
        sshString(''), sshString(''), sshString(''), sshString(ca.getPublicSSH())
      ])
      const signature = Buffer.concat([sshString(ca.type), sshString(ca.sign(body))])
      const certificate = Buffer.concat([body, sshString(signature)])
      const text = certType + ' ' + certificate.toString('base64')
      const certificatePath = signer.privateKeyPath + '-cert.pub'
      fs.writeFileSync(certificatePath, text.replace(' ', '\t') + '\n')
      const { certificateIdentities, fingerprint } = require('../../app/server/session-ssh/agent')
      assert.deepEqual(certificateIdentities(text, [ca]), [])
      assert.deepEqual(certificateIdentities(type + ' ' + certificate.toString('base64'), [key]), [])
      assert.equal(certificateIdentities(text.replace(' ', '  '), [key]).length, 1)
      assert.equal(certificateIdentities(certificate, [key]).length, 1)
      const wrong = parseKey(utils.generateKeyPairSync(type).private)
      assert.deepEqual(certificateIdentities(certificate, [wrong]), [])

      const offers = []
      const server = await startServer(signer.publicKey, {
        certificate,
        onAuth: ctx => { if (ctx.signature) offers.push(ctx.key.algo) }
      })
      t.after(() => server.close())
      const { OpenSSHAgent } = require('@electerm/ssh2')
      const agentKeys = [parseKey(signer.publicKey)]
      t.mock.method(OpenSSHAgent.prototype, 'getIdentities', cb => cb(null, agentKeys))
      const sign = t.mock.method(OpenSSHAgent.prototype, 'sign', (pub, data, opts, cb) => {
        assert.deepEqual(pub.getPublicSSH(), key.getPublicSSH())
        cb(null, key.sign(data))
      })
      for (const credentials of [
        { privateKey: signer.privateKey, passphrase: 'secret', certificate: text },
        { identityFiles: [signer.privateKeyPath], certificatePath },
        { agentIdentity: signer.publicKey, sshAgent: path.join(tmpDir, 'agent'), certificatePath }
      ]) {
        const term = await session({
          ...credentials,
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          useSshAgent: !!credentials.sshAgent,
          enableSsh: false
        }, makeWs({ answers: ['secret'] }))
        term.kill()
      }
      assert.deepEqual(offers, [certType, certType, certType])
      assert.equal(sign.mock.callCount(), 1)

      // ssh-add can load both the raw key and its companion certificate.
      // The configured certificate should occur once, before the raw fallback.
      const { buildConnectOptions } = require('../../app/server/session-ssh/options')
      const { promisify } = require('node:util')
      const native = parseKey(certificate)
      assert.deepEqual(certificateIdentities(text, [native]), [native])
      agentKeys.push(native)
      // The picker should pin the signer across certificate renewals, even
      // when the agent exposes only the certificate.
      const { listAgentIdentities } = require('../../app/lib/ssh-smart-card')
      const socket = await pickerAgent(t, stream => {
        const entries = agentKeys.flatMap(k => [sshString(k.getPublicSSH()), sshString('fixture')])
        stream.end(sshString(Buffer.concat([Buffer.from([12, 0, 0, 0, agentKeys.length]), ...entries])))
      })
      const pickerPins = async () => (await listAgentIdentities(socket)).identities.map(i => i.fingerprint)
      assert.deepEqual(await pickerPins(), [fingerprint(key)])
      for (const password of [undefined, 'fallback']) {
        const { agent, remainingAgent } = buildConnectOptions({ sshAgent: path.join(tmpDir, 'agent'), certificatePath, password })
        const blobs = []
        for (const source of [agent, remainingAgent].filter(Boolean)) {
          const keys = await promisify(source.getIdentities).call(source)
          for (const key of keys) blobs.push(key.getCertificateBuffer?.() || key.getPublicSSH())
        }
        assert.deepEqual(blobs, [certificate, key.getPublicSSH()])
      }

      // ssh-add -l prints the same fingerprint for a key and its certificate.
      // An explicit certificate is preferred. Otherwise keep the agent order.
      async function checkPin (agentIdentity, file, expected) {
        const { agent } = buildConnectOptions({ sshAgent: path.join(tmpDir, 'agent'), agentIdentity, certificatePath: file })
        const selected = await promisify(agent.getIdentities).call(agent)
        assert.deepEqual(selected.map(key => key.getCertificateBuffer?.() || key.getPublicSSH()), expected)
      }
      for (const pin of [signer.publicKey, fingerprint(key)]) {
        await checkPin(pin, undefined, [key.getPublicSSH(), certificate])
        await checkPin(pin, certificatePath, [certificate, key.getPublicSSH()])
      }
      await checkPin(text, undefined, [certificate])
      await checkPin(fingerprint(wrong), undefined, [])

      // ssh-add -d -k can leave only the certificate in the agent.
      agentKeys.shift()
      assert.deepEqual(await pickerPins(), [fingerprint(key)])
      for (const pin of [signer.publicKey, fingerprint(key)]) {
        await checkPin(pin, undefined, [certificate])
        await checkPin(pin, certificatePath, [certificate])
      }
      await checkPin(fingerprint(wrong), certificatePath, [])
    })
  }

  for (const type of ['ed25519', 'ecdsa']) {
    test('preserves the OpenSSH security-key algorithm, flags and counter for ' + type + ' certificates', async t => {
      const subject = generateKey({ dir: tmpDir, name: 'subject', type })
      const ca = generateKey({ dir: tmpDir, name: 'ca' })
      const raw = parseKey(subject.publicKey)
      const algorithm = 'sk-' + raw.type + '@openssh.com'
      const certAlgorithm = 'sk-' + raw.type + '-cert-v01@openssh.com'
      const publicBlob = Buffer.concat([sshString(algorithm), raw.getPublicSSH().subarray(4 + raw.type.length), sshString('ssh:')])
      const publicFile = path.join(tmpDir, 'security-key.pub')
      fs.writeFileSync(publicFile, algorithm + ' ' + publicBlob.toString('base64'))
      runCommand('ssh-keygen', ['-s', ca.keyPath, '-I', 'security-key', publicFile])
      const certificatePath = path.join(tmpDir, 'security-key-cert.pub')
      const certificate = Buffer.from(fs.readFileSync(certificatePath, 'utf8').split(/\s+/)[1], 'base64')

      // Exercise ssh2's agent-reply decoder and SSH packet encoder. The
      // fixture signature is deliberately inert and the server rejects it.
      const signature = Buffer.concat([sshString(algorithm), sshString('fixture signature'), Buffer.from([1, 0, 0, 0, 7])])
      const response = sshString(Buffer.concat([Buffer.from([14]), sshString(signature)]))
      const { AgentProtocol, OpenSSHAgent } = require('@electerm/ssh2')
      t.mock.method(OpenSSHAgent.prototype, 'getIdentities', callback => callback(null, [parseKey(publicBlob)]))
      t.mock.method(OpenSSHAgent.prototype, 'sign', (key, data, opts, callback) => {
        const protocol = new AgentProtocol(true)
        protocol.sign(key, data, opts, callback)
        protocol.end(response)
      })
      const received = []
      const server = await startServer(subject.publicKey, {
        certificate,
        onAuth: ctx => { if (ctx.signature) received.push([ctx.key.algo, ctx.key.data, ctx.signature]) }
      })
      t.after(() => server.close())
      await assert.rejects(session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        enableSsh: false,
        sshAgent: path.join(tmpDir, 'fixture-agent'),
        identityFiles: [publicFile],
        certificatePath
      }, makeWs()))
      assert.deepEqual(received, [[certAlgorithm, certificate, signature]])
    })
  }

  for (const type of ['ed25519', 'rsa']) {
    test('an agent signs for its configured ' + type + ' certificate before opening an encrypted key file', async t => {
      const signer = generateKey({ dir: tmpDir, name: 'signer', type })
      const agent = startAgent(signer.keyPath)
      t.after(() => agent.kill())
      const ca = generateKey({ dir: tmpDir, name: 'ca' })
      runCommand('ssh-keygen', ['-s', ca.keyPath, '-I', 'fixture', signer.keyPath + '.pub'])
      runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'on-disk passphrase', '-f', signer.keyPath])
      const certificatePath = signer.keyPath + '-cert.pub'
      const certificate = Buffer.from(fs.readFileSync(certificatePath, 'utf8').split(/\s+/)[1], 'base64')
      for (const requireCertificate of [true, false]) {
        const offers = []
        const server = await startServer(signer.publicKey, {
          certificate: requireCertificate ? certificate : undefined,
          onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
        })
        t.after(() => server.close())
        const prompts = []
        const term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          enableSsh: false,
          sshAgent: agent.env.SSH_AUTH_SOCK,
          identityFiles: [signer.keyPath],
          privateKeyPath: signer.keyPath,
          certificatePath
        }, makeWs({ onPrompt: prompt => prompts.push(prompt) }))
        term.kill()
        assert.deepEqual(prompts, [])
        assert.deepEqual(offers, requireCertificate ? [certificate] : [certificate, parseKey(signer.publicKey).getPublicSSH()])
      }
    })
  }

  test('an IdentityFile can complete publickey,password on the same connection', async t => {
    const signingKey = generateKey({ dir: tmpDir, name: 'signing' })
    const methods = []
    const server = await startServer(signingKey.publicKey, {
      secondPassword: 'second factor',
      onAuth: ctx => methods.push(ctx.method)
    })
    t.after(() => server.close())
    const prompts = []
    const term = await session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      identityFiles: [signingKey.keyPath],
      useSshAgent: false,
      enableSsh: false
    }, makeWs({ answers: ['second factor'], onPrompt: prompt => prompts.push(prompt) }))
    term.kill()
    assert.deepEqual(methods, ['none', 'publickey', 'publickey', 'password'])
    assert.equal(prompts.length, 1)
  })

  test('import combines global and matching host identities in declaration order', async () => {
    const configPath = path.join(tmpDir, 'ordered-config')
    fs.writeFileSync(configPath, [
      'IdentityFile global', 'Host *.team !backup.team', '  IdentitiesOnly yes',
      '  IdentityFile group', 'Host admin.team alias.team', '  IdentityFile personal',
      'Host backup.team', 'Host *', '  IdentityFile last'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmarks.map(b => b.title), ['admin.team', 'alias.team', 'backup.team'])
    for (const bookmark of bookmarks.slice(0, 2)) {
      assert.deepEqual(bookmark.identityFiles, ['global', 'group', 'personal', 'last'])
    }
    assert.deepEqual(bookmarks[2].identityFiles, ['global', 'last'])
    assert.equal(bookmarks[2].identitiesOnly, false)
  })

  test('import expands escaped host and agent socket tokens only once', async () => {
    const configPath = path.join(tmpDir, 'escaped-tokens')
    fs.writeFileSync(configPath, [
      'Host app', '  HostName fe80::1%%host0', '  IdentityAgent /tmp/%n-%%p-%p'
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(bookmark.host, 'fe80::1%host0')
    assert.equal(bookmark.sshAgent, '/tmp/app-%p-22')
  })

  test('import keeps agent authentication separate from forwarding on each hop', async () => {
    const configPath = path.join(tmpDir, 'agent-forwarding')
    fs.writeFileSync(configPath, [
      'Host app', '  ProxyJump relay', '  IdentityAgent $SSH_AUTH_SOCK',
      'Match exec "true" originalhost app', '  ForwardAgent no',
      'Host relay', '  IdentityAgent /tmp/relay.sock', '  ForwardAgent /tmp/relay.sock',
      'Host *', '  ForwardAgent yes'
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const [hop] = bookmark.connectionHoppings
    assert.equal(bookmark.sshAgent, '$SSH_AUTH_SOCK')
    assert.equal(hop.sshAgent, '/tmp/relay.sock')
    for (const endpoint of [bookmark, hop]) {
      assert.equal(endpoint.useSshAgent, true)
      assert.notEqual(endpoint.agentForward, true)
    }
  })

  test('imports certificate snapshots without restoring disabled identities or forwarding the agent', async () => {
    const configPath = path.join(tmpDir, 'certificate-snapshots')
    for (const alias of ['target', 'relay']) {
      fs.writeFileSync(path.join(os.homedir(), alias + '.pub'), alias + ' first\n')
      fs.writeFileSync(path.join(os.homedir(), alias + '-2.pub'), alias + ' second\n')
    }
    fs.writeFileSync(configPath, [
      'Host target', '  ProxyJump relay', 'Host relay', '  IdentityAgent none',
      'Host *', '  IdentityFile none', '  ForwardAgent yes',
      '  CertificateFile ~/%n.pub', '  CertificateFile ~\\%n-2.pub'
    ].join('\n'))
    const [target] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const [relay] = target.connectionHoppings
    assert.equal(target.useSshAgent, true)
    assert.equal(relay.useSshAgent, false)
    for (const endpoint of [target, relay]) {
      assert.deepEqual(endpoint.identityFiles, [])
      assert.equal(endpoint.agentForward, undefined)
      assert.equal(endpoint.certificate, endpoint.host + ' first\n' + endpoint.host + ' second')
      assert.equal(endpoint.certificateFiles, undefined)
      assert.equal(endpoint.certificatePath, undefined)
    }
  })

  test('Match host and originalhost ignore case, while tagged matches the configured tag', async () => {
    const configPath = path.join(tmpDir, 'match-config')
    fs.writeFileSync(configPath, [
      'Host service', '  HostName real.host', '  Tag Admin',
      'Match host REAL.HOST originalhost SERVICE', '  IdentitiesOnly yes',
      'Match tagged admin', '  IdentityFile unrelated.pub',
      'Match tagged Admin', '  IdentityFile personal.pub'
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmark.identityFiles, ['personal.pub'])
  })

  test('preserves quoted paths and evaluates every Match criterion on the appropriate pass', async () => {
    const configPath = path.join(tmpDir, 'final-pass-config')
    fs.writeFileSync(configPath, [
      'Host app', '  HostName %h.Example.Test',
      'Match !final originalhost app', '  User first-pass',
      'Match originalhost z* originalhost *pp', '  IdentityFile unrelated.pub',
      'Match tagged "" originalhost app', '  IdentityFile untagged.pub',
      'Match final', 'Host app.example.test', '  IdentitiesOnly yes',
      "  IdentityFile 'dir with spaces/personal key.pub' # selected"
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(bookmark.host, 'app.example.test')
    assert.equal(bookmark.username, 'first-pass')
    assert.deepEqual(bookmark.identityFiles, ['untagged.pub', 'dir with spaces/personal key.pub'])
  })

  test('evaluates canonical, shell and forwarding rules for each ProxyJump URI endpoint', async () => {
    const configPath = path.join(tmpDir, 'canonical-config')
    fs.writeFileSync(configPath, [
      'Host target', '  HostName 127.0.0.1', '  CanonicalizeHostname yes', '  ProxyJump ssh://alice%40domain@relay:2222/,ssh://[::1]:2201',
      'Host relay', '  HostName localhost',
      'Host 127.0.0.1', '  IdentitiesOnly yes', '  User remote',
      'Match sessiontype shell !command rsync', '  IdentityFile shell.pub',
      'Match sessiontype none', '  IdentitiesOnly yes', '  IdentityFile forwarding.pub'
    ].join('\n'))
    const [target] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(target.username, 'remote')
    assert.deepEqual(target.identityFiles, ['shell.pub'])
    assert.equal(target.identitiesOnly, undefined)
    const [relay, ipv6] = target.connectionHoppings
    assert.deepEqual([relay.host, relay.username, relay.port], ['localhost', 'alice@domain', 2222])
    assert.deepEqual([ipv6.host, ipv6.port], ['::1', 2201])
    for (const hop of [relay, ipv6]) assert.deepEqual(hop.identityFiles, ['forwarding.pub'])
  })

  test('canonical host lookups yield to the event loop during import', async t => {
    const configPath = path.join(tmpDir, 'canonical-lookup')
    fs.writeFileSync(configPath, ['Host one two three', '  HostName localhost', '  CanonicalizeHostname yes'].join('\n'))
    const native = spawnSync('ssh', ['-G', '-F', configPath, 'one'], { encoding: 'utf8' })
    if (native.status !== 0) return t.skip('OpenSSH unavailable')
    let yielded = false
    const tick = setImmediate(() => { yielded = true })
    try {
      const rows = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
      assert.deepEqual(rows.map(b => b.host), ['localhost', 'localhost', 'localhost'])
      assert.ok(yielded)
    } finally {
      clearImmediate(tick)
    }
  })

  test('imports localnetwork rules using the client network configuration', async t => {
    const configPath = path.join(tmpDir, 'network-config')
    fs.writeFileSync(configPath, [
      'Host app', '  HostName localhost', '  CanonicalizeHostname yes',
      'Match localnetwork 127.0.0.0/8 originalhost app', '  IdentityFile loopback.pub', '  IdentitiesOnly yes'
    ].join('\n'))
    const native = spawnSync('ssh', ['-G', '-F', configPath, 'app'], { encoding: 'utf8' })
    if (native.status !== 0) return t.skip('OpenSSH with Match localnetwork unavailable')
    assert.match(native.stdout, /^identityfile loopback.pub$/m)
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(bookmark.host, 'localhost')
    assert.deepEqual(bookmark.identityFiles, ['loopback.pub'])
    assert.equal(bookmark.identitiesOnly, undefined)
  })

  test('multi-alias and included hosts preserve the resolved tunnel and keepalive settings', async () => {
    const configPath = path.join(tmpDir, 'config')
    const include = path.join(tmpDir, 'tunnels')
    fs.writeFileSync(configPath, ['Include ' + include, 'Host *', '  LocalForward 6743 localhost:23'].join('\n'))
    fs.writeFileSync(include, [
      'Host target relay', '  HostName 127.0.0.1', '  ServerAliveInterval 97', '  ServerAliveCountMax 8',
      '  LocalForward 6742 localhost:22', '  RemoteForward [::1]:4400 localhost:44', '  DynamicForward 1080',
      '  RemoteForward 9000 localhost:3000'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmarks.map(b => b.title), ['target', 'relay'])
    for (const bookmark of bookmarks) {
      assert.equal(bookmark.keepaliveInterval, 97000)
      assert.equal(bookmark.keepaliveCountMax, 8)
      // [type, local host, local port, remote host, remote port]
      assert.deepEqual(bookmark.sshTunnels.map(t => [t.sshTunnel, t.sshTunnelLocalHost, t.sshTunnelLocalPort, t.sshTunnelRemoteHost, t.sshTunnelRemotePort]), [
        ['forwardLocalToRemote', '127.0.0.1', 6742, 'localhost', 22], ['forwardLocalToRemote', '127.0.0.1', 6743, 'localhost', 23],
        // RemoteForward: the server listens (remote) and this machine is the target (local)
        ['forwardRemoteToLocal', 'localhost', 44, '::1', 4400], ['forwardRemoteToLocal', 'localhost', 3000, '127.0.0.1', 9000],
        ['dynamicForward', '127.0.0.1', 1080, undefined, undefined]
      ])
    }
  })

  test('imports a RemoteForward without a target as a SOCKS proxy on the server', async () => {
    const configPath = path.join(tmpDir, 'reverse-socks')
    fs.writeFileSync(configPath, [
      'Host open', '  RemoteForward 9000', '  RemoteForward [::1]:9001', '  RemoteForward 9002 localhost:3000',
      '  RemoteForward 0', '  RemoteForward /tmp/remote.sock',
      'Host any', '  RemoteForward 9000 # comment', '  PermitRemoteOpen any',
      'Host limited', '  RemoteForward 9000', '  PermitRemoteOpen intranet:80',
      'Host cleared', '  RemoteForward 9000', '  ClearAllForwardings yes'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const tunnels = bookmarks.map(b => [b.title, (b.sshTunnels || []).map(t => [t.sshTunnel, t.sshTunnelRemoteHost, t.sshTunnelRemotePort])])
    assert.deepEqual(tunnels, [
      ['open', [
        ['forwardRemoteToLocal', '127.0.0.1', 9002],
        ['remoteDynamicForward', '127.0.0.1', 9000], ['remoteDynamicForward', '::1', 9001]
      ]],
      ['any', [['remoteDynamicForward', '127.0.0.1', 9000]]],
      ['limited', []],
      ['cleared', []]
    ])
  })

  test('imports keepalive intervals with time units only within the Node.js timer range', async () => {
    const configPath = path.join(tmpDir, 'config')
    const intervals = {
      0: 0,
      90: 90,
      '1m': 60,
      '2M': 120,
      '1h30m': 5400,
      '1m30': 90,
      2147483: 2147483,
      2147484: undefined,
      '24d21h': undefined,
      '4w': undefined,
      soon: undefined
    }
    fs.writeFileSync(configPath, Object.keys(intervals).map((value, i) => {
      return `Host host${i}\n  HostName 127.0.0.1\n  ServerAliveInterval ${value}`
    }).join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(
      bookmarks.map(b => b.keepaliveInterval),
      Object.values(intervals).map(seconds => seconds && seconds * 1000)
    )
  })

  test('a legacy inline encrypted identity reuses its agent signer and can still sign without it', async t => {
    const old = generateKey({ dir: tmpDir, name: 'legacy-key' })
    const other = generateKey({ dir: tmpDir, name: 'other-key' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [old.keyPath], { env: agent.env })
    runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'legacy-secret', '-f', old.keyPath])
    const legacy = legacyInlineBookmark(fs.readFileSync(old.keyPath, 'utf8'))
    fs.unlinkSync(old.keyPath)
    fs.unlinkSync(old.keyPath + '.pub')
    const offered = []
    const server = await startServer(old.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
    })
    t.after(() => server.close())
    for (const socket of [agent.env.SSH_AUTH_SOCK, path.join(tmpDir, 'missing.sock')]) {
      const prompts = []
      const term = await session({
        ...legacy, host: '127.0.0.1', port: server.port, username: USERNAME, useSshAgent: true, sshAgent: socket, enableSsh: false
      }, makeWs({ answers: ['legacy-secret'], onPrompt: p => prompts.push(p) }))
      term.kill()
      assert.equal(prompts.length, socket === agent.env.SSH_AUTH_SOCK ? 0 : 1)
    }
    assert.deepEqual(offered, [old, old].map(key => parseKey(key.publicKey).getPublicSSH()))
  })

  test('a malformed companion public file preserves the matching agent key for a private IdentityFile', async t => {
    const selected = generateKey({ dir: tmpDir, name: 'selected' })
    const other = generateKey({ dir: tmpDir, name: 'other' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [selected.keyPath], { env: agent.env })
    runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'locked', '-f', selected.keyPath])
    fs.writeFileSync(selected.keyPath + '.pub', 'malformed public key')
    const offered = []
    const server = await startServer(selected.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, sshAgent: agent.env.SSH_AUTH_SOCK, enableSsh: false }
    const term = await session({ ...base, identityFiles: [selected.keyPath] }, makeWs())
    term.kill()
    assert.deepEqual(offered, [parseKey(selected.publicKey).getPublicSSH()])
    offered.length = 0
    await assert.rejects(session({ ...base, identityFiles: [selected.keyPath + '.pub'] }, makeWs()))
    assert.deepEqual(offered, [])
  })

  test('a rotated private file wins over a well-formed stale public companion', async t => {
    const actual = generateKey({ dir: tmpDir, name: 'actual', passphrase: 'unlock' })
    const stale = generateKey({ dir: tmpDir, name: 'stale' })
    const agent = startAgent(stale.keyPath)
    t.after(() => agent.kill())
    fs.writeFileSync(actual.keyPath + '.pub', stale.publicKey)
    const offers = []
    const server = await startServer(actual.publicKey, {
      alternateKey: stale.publicKey,
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const term = await session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      enableSsh: false,
      sshAgent: agent.env.SSH_AUTH_SOCK,
      identityFiles: [actual.keyPath]
    }, makeWs({ answers: ['unlock'] }))
    term.kill()
    assert.deepEqual(offers, [parseKey(actual.publicKey).getPublicSSH()])
  })

  test('a rotated encrypted PEM file wins over its old agent identity with a saved or prompted passphrase', async t => {
    const selected = generateKey({ dir: tmpDir, name: 'selected', type: 'rsa', bits: 2048 })
    runCommand('ssh-keygen', ['-p', '-m', 'PEM', '-P', '', '-N', 'unlock', '-f', selected.keyPath])
    const stale = generateKey({ dir: tmpDir, name: 'stale' })
    fs.writeFileSync(selected.keyPath + '.pub', stale.publicKey)
    const agent = startAgent(stale.keyPath)
    t.after(() => agent.kill())
    const offers = []
    const server = await startServer(selected.publicKey, {
      alternateKey: stale.publicKey,
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    for (const passphrase of ['unlock', undefined]) {
      offers.length = 0
      const prompts = []
      const term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        enableSsh: false,
        sshAgent: agent.env.SSH_AUTH_SOCK,
        identityFiles: [selected.keyPath],
        passphrase
      }, makeWs({ answers: ['unlock'], onPrompt: prompt => prompts.push(prompt) }))
      term.kill()
      assert.deepEqual(offers, [parseKey(selected.publicKey).getPublicSSH()])
      assert.equal(prompts.length, passphrase ? 0 : 1)
    }
  })

  test('an imported destination without an IdentityFile signs locally through its jump host', async t => {
    const sshDir = path.join(os.homedir(), '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    const targetKey = generateKey({ dir: sshDir, name: 'id_ed25519' })
    const relayKey = generateKey({ dir: tmpDir, name: 'relay-key' })
    const target = await startServer(targetKey.publicKey)
    t.after(() => target.close())
    const relay = await startServer(relayKey.publicKey, { forwardPort: target.port })
    t.after(() => relay.close())
    const configPath = path.join(tmpDir, 'local-signing')
    fs.writeFileSync(configPath, [
      'IdentityAgent none', 'Host app', '  ProxyJump relay', '  Port ' + target.port,
      'Host relay', '  IdentityFile ' + relayKey.keyPath, '  Port ' + relay.port,
      'Host *', '  HostName 127.0.0.1', '  User ' + USERNAME
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const term = await session({ ...bookmark, enableSsh: false }, makeWs())
    term.kill()
  })

  test('reordering configured identity files preserves the first disk candidate', async t => {
    const old = generateKey({ dir: tmpDir, name: 'original' })
    const first = generateKey({ dir: tmpDir, name: 'preferred' })
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const bookmark = savedSshAuthFields({
      authType: 'privateKey', privateKeyPath: old.keyPath, identityFiles: [old.keyPath, first.keyPath]
    }, { identityFiles: [first.keyPath, old.keyPath] }, { editIdentityFiles: true })
    const offered = []
    const server = await startServer(first.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const term = await session({ ...bookmark, host: '127.0.0.1', port: server.port, username: USERNAME, useSshAgent: false, enableSsh: false }, makeWs())
    term.kill()
    assert.deepEqual(offered, [parseKey(first.publicKey).getPublicSSH()])
  })

  test('after a rejected inline key, CLI and MCP use the explicit identity files in order', async t => {
    const inline = generateKey({ dir: tmpDir, name: 'inline' })
    const oldPath = generateKey({ dir: tmpDir, name: 'overridden' })
    const file = generateKey({ dir: tmpDir, name: 'authorized' })
    const offers = []
    const server = await startServer(file.publicKey, {
      alternateKey: oldPath.publicKey,
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const { cliSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const { fixBookmarkData } = await import('../../client/components/bookmark-form/fix-bookmark-default.js')
    const options = {
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      enableSsh: false,
      privateKey: inline.privateKey,
      privateKeyPath: oldPath.keyPath,
      identityFiles: [file.keyPath]
    }
    for (const credentials of [
      cliSshAuthFields({ ...options, sshAgent: path.join(tmpDir, 'stale.sock') }),
      fixBookmarkData({ ...options, useSshAgent: false })
    ]) {
      offers.length = 0
      const login = await session(credentials, makeWs())
      login.kill()
      assert.deepEqual(offers, [inline, file].map(k => parseKey(k.publicKey).getPublicSSH()))
    }
  })

  test('changing a legacy imported path replaces its embedded private key at login', async t => {
    const previous = generateKey({ dir: tmpDir, name: 'old' })
    const selected = generateKey({ dir: tmpDir, name: 'replacement' })
    const legacy = legacyInlineBookmark(previous.privateKey)
    const agent = startAgent(previous.keyPath)
    t.after(() => agent.kill())
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const bookmark = savedSshAuthFields(legacy, { ...legacy, privateKeyPath: selected.keyPath })
    const offered = []
    const server = await startServer(selected.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const options = { ...bookmark, host: '127.0.0.1', username: USERNAME, enableSsh: false, useSshAgent: true, sshAgent: agent.env.SSH_AUTH_SOCK }
    const term = await session({ ...options, port: server.port }, makeWs())
    term.kill()
    assert.deepEqual(offered, [parseKey(selected.publicKey).getPublicSSH()])
    offered.length = 0
    const retired = await startServer(previous.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
    })
    t.after(() => retired.close())
    await assert.rejects(session({ ...options, port: retired.port }, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offered, [parseKey(selected.publicKey).getPublicSSH()])
  })

  test('replacing an imported key retires the certificate for its old agent signer', async t => {
    const previous = generateKey({ dir: tmpDir, name: 'original' })
    const selected = generateKey({ dir: tmpDir, name: 'replacement' })
    const ca = generateKey({ dir: tmpDir, name: 'ca' })
    const agent = startAgent(previous.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-keygen', ['-s', ca.keyPath, '-I', 'original', previous.keyPath + '.pub'])
    const certFile = previous.keyPath + '-cert.pub'
    const configPath = path.join(tmpDir, 'cert-config')
    fs.writeFileSync(configPath, [
      'Host target', '  IdentitiesOnly yes', '  IdentityFile ' + previous.keyPath, '  CertificateFile ' + certFile
    ].join('\n'))
    const [original] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const edited = savedSshAuthFields(original, { ...original, privateKeyPath: selected.keyPath })
    const offers = []
    const retired = await startServer(previous.publicKey, {
      certificate: Buffer.from(fs.readFileSync(certFile, 'utf8').split(/\s+/)[1], 'base64'),
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => retired.close())
    const options = { host: '127.0.0.1', port: retired.port, username: USERNAME, sshAgent: agent.env.SSH_AUTH_SOCK, enableSsh: false }
    const first = await session({ ...original, ...options }, makeWs())
    first.kill()
    offers.length = 0
    await assert.rejects(session({ ...edited, ...options }, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offers, [parseKey(selected.publicKey).getPublicSSH()])
  })

  test('a dynamic rule never imports an unrestricted identity or runs its command', async () => {
    const configPath = path.join(tmpDir, 'dynamic-config')
    const marker = path.join(tmpDir, 'executed')
    fs.writeFileSync(configPath, [
      'Host static dynamic via-dynamic', 'Host static', '  IdentityFile static.pub',
      'Host via-dynamic', '  ProxyJump dynamic',
      'Match exec "touch ' + marker + '" originalhost dynamic', '  IdentitiesOnly yes', '  IdentityFile personal.pub'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmarks.map(b => b.title), ['static'])
    assert.equal(fs.existsSync(marker), false)
  })

  test('the first matching ProxyCommand or ProxyJump determines the route', async () => {
    const configPath = path.join(tmpDir, 'proxy-precedence')
    fs.writeFileSync(configPath, [
      'Host direct', '  ProxyCommand none',
      'Host indirect', '  ProxyJump bastion', '  ProxyCommand none',
      'Host bastion', '  ProxyJump none',
      'Host helper', '  ProxyCommand helper %h %p',
      'Host via-helper', '  ProxyJump helper',
      'Host explicit', '  ProxyJump bastion,helper',
      'Host *', '  ProxyJump bastion'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmarks.map(b => b.title), ['direct', 'indirect', 'bastion', 'explicit'])
    const [direct, indirect] = bookmarks
    assert.equal(direct.connectionHoppings, undefined)
    assert.deepEqual(indirect.connectionHoppings.map(h => h.host), ['bastion'])
  })

  test('mixed-case ProxyJump none keeps direct imports and expands an empty jump token', async () => {
    const configPath = path.join(tmpDir, 'direct-route')
    for (const config of [
      ['ProxyJump None', 'Host direct', '  ProxyCommand unused'],
      ['Host direct', '  ProxyJump NONE'],
      ['Host direct', '  ProxyCommand nOnE', '  ProxyJump unused']
    ]) {
      fs.writeFileSync(configPath, [...config, '  HostName localhost', '  IdentityFile key%j', '  IdentitiesOnly yes'].join('\n'))
      const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
      assert.equal(bookmark.host, 'localhost')
      assert.equal(bookmark.connectionHoppings, undefined)
      assert.deepEqual(bookmark.identityFiles, ['key'])
    }
  })

  test('tokenized key paths use each jump host’s alias, hostname, username and port', async () => {
    const configPath = path.join(tmpDir, 'path-tokens')
    fs.writeFileSync(configPath, [
      'Host target', '  ProxyJump jump-user@relay:2022',
      'Host relay', '  HostName %h.example',
      'Host *', '  IdentitiesOnly yes', '  IdentityFile ~/.ssh/%n-%h-%p-%r-%%'
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const [hop] = bookmark.connectionHoppings
    assert.deepEqual(hop.identityFiles, ['~/.ssh/relay-relay.example-2022-jump-user-%'])
    assert.equal(hop.privateKeyPath, hop.identityFiles[0])
  })

  test('imports scoped Include files and transitive jumps with the configured keys only', async () => {
    const sshDir = path.join(os.homedir(), '.ssh')
    const fragments = path.join(sshDir, 'conf.d')
    fs.mkdirSync(fragments, { recursive: true })
    fs.writeFileSync(path.join(fragments, '10-keys'), [
      'Host edge?', '  IdentityFile automation.pub',
      'Host edge', '  IdentitiesOnly yes', '  IdentityFile personal.pub',
      'Host inner', '  ProxyJump outer', '  User relay',
      'Host outer', '  HostName 192.0.2.4', '  User bastion'
    ].join('\n'))
    fs.writeFileSync(path.join(fragments, '20-keys'), 'Host edge\n  IdentityFile second.pub')
    fs.writeFileSync(path.join(sshDir, 'edge-only'), 'IdentityFile conditional.pub')
    const configPath = path.join(sshDir, 'config')
    fs.writeFileSync(configPath, [
      'Include conf.d/*', 'Host edge', '  Include ' + '$' + '{HOME}/.ssh/%n-only', '  ProxyJump inner',
      'Host explicit', '  ProxyJump first,inner', 'Host cycle', '  ProxyJump cycle'
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const edge = bookmarks.find(b => b.title === 'edge')
    assert.deepEqual(edge.identityFiles, ['personal.pub', 'second.pub', 'conditional.pub'])
    assert.deepEqual(edge.connectionHoppings.map(h => [h.host, h.username]), [['192.0.2.4', 'bastion'], ['inner', 'relay']])
    assert.deepEqual(bookmarks.find(b => b.title === 'explicit').connectionHoppings.map(h => h.host), ['first', 'inner'])
    assert.equal(bookmarks.some(b => b.title === 'cycle'), false)
  })

  test('imports hosts from Include paths under the home directory or with native separators', async () => {
    const sshDir = path.join(os.homedir(), '.ssh')
    const fragments = path.join(sshDir, 'conf.d')
    fs.mkdirSync(fragments, { recursive: true })
    for (const name of ['tilde', 'absolute', 'relative']) {
      fs.writeFileSync(path.join(fragments, name), 'Host ' + name)
    }
    const configPath = path.join(sshDir, 'config')
    fs.writeFileSync(configPath, [
      'Include ~/.ssh/conf.d/tilde*',
      'Include "' + path.join(fragments, 'absolute') + '"',
      'Include ' + path.join('conf.d', 'relative')
    ].join('\n'))
    const bookmarks = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmarks.map(b => b.title), ['tilde', 'absolute', 'relative'])
  })

  test('an agent-selected public IdentityFile completes a password challenge on the same connection', async t => {
    const sshDir = path.join(os.homedir(), '.ssh')
    fs.mkdirSync(sshDir)
    const signingKey = generateKey({ dir: sshDir, name: USERNAME })
    const agent = startAgent(signingKey.keyPath)
    t.after(() => agent.kill())
    fs.unlinkSync(signingKey.keyPath)
    const configPath = path.join(tmpDir, 'global-config')
    fs.writeFileSync(configPath, [
      'IdentitiesOnly yes', 'IdentityFile "' + '$' + '{HOME}/.ssh/%r.pub"',
      'IdentityAgent ' + agent.env.SSH_AUTH_SOCK,
      'Host target', '  HostName 127.0.0.1', '  User ' + USERNAME
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.deepEqual(bookmark.identityFiles, [signingKey.keyPath + '.pub'])
    const methods = []
    const server = await startServer(signingKey.publicKey, {
      secondPassword: 'second factor',
      onAuth: ctx => methods.push(ctx.method)
    })
    t.after(() => server.close())
    const term = await session({ ...bookmark, port: server.port, enableSsh: false }, makeWs({ answers: ['second factor'] }))
    term.kill()
    assert.deepEqual(methods, ['none', 'publickey', 'publickey', 'password'])
  })

  test('a public IdentityFile with IdentitiesOnly no prefers its agent key and permits others', async t => {
    const other = generateKey({ dir: tmpDir, name: 'other' })
    const preferred = generateKey({ dir: tmpDir, name: 'personal key' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [preferred.keyPath], { env: agent.env })
    fs.unlinkSync(preferred.keyPath)
    const configPath = path.join(tmpDir, 'prefer-config')
    fs.writeFileSync(configPath, [
      "IdentityFile '" + preferred.keyPath + ".pub'",
      'IdentityAgent ' + agent.env.SSH_AUTH_SOCK, 'Host app', '  HostName 127.0.0.1', '  User ' + USERNAME
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(bookmark.privateKey, undefined)
    for (const accepted of [preferred, other]) {
      const offered = []
      const server = await startServer(accepted.publicKey, {
        onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
      })
      t.after(() => server.close())
      const term = await session({ ...bookmark, port: server.port, enableSsh: false }, makeWs())
      term.kill()
      const expected = accepted === preferred ? [preferred] : [preferred, other]
      assert.deepEqual(offered, expected.map(key => parseKey(key.publicKey).getPublicSSH()))
    }
  })

  test('an imported disk identity precedes unlisted agent keys even when the certificate is missing', async t => {
    const preferred = generateKey({ dir: tmpDir, name: 'disk' })
    const other = generateKey({ dir: tmpDir, name: 'agent-only' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    const configPath = path.join(tmpDir, 'disk-first-config')
    fs.writeFileSync(configPath, [
      'Host target', '  HostName 127.0.0.1', '  User ' + USERNAME,
      '  IdentityAgent ' + agent.env.SSH_AUTH_SOCK, '  IdentityFile ' + preferred.keyPath,
      '  CertificateFile ' + path.join(tmpDir, 'missing-cert.pub')
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    assert.equal(bookmark.identitiesOnly, false)
    for (const accepted of [preferred, other]) {
      const offered = []
      const server = await startServer(accepted.publicKey, {
        onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offered.push(ctx.key.data) }
      })
      t.after(() => server.close())
      const term = await session({ ...bookmark, port: server.port, enableSsh: false }, makeWs())
      term.kill()
      const expected = accepted === preferred ? [preferred] : [preferred, other]
      assert.deepEqual(offered, expected.map(k => parseKey(k.publicKey).getPublicSSH()))
    }
    // Once the preferred key is loaded and rejected, do not prompt to unlock
    // its identical disk copy before trying the remaining agent identities.
    runCommand('ssh-add', [preferred.keyPath], { env: agent.env })
    runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'encrypted', '-f', preferred.keyPath])
    const prompts = []
    const server = await startServer(other.publicKey)
    t.after(() => server.close())
    const term = await session({ ...bookmark, port: server.port, enableSsh: false }, makeWs({ onPrompt: p => prompts.push(p) }))
    term.kill()
    assert.deepEqual(prompts, [])
  })

  test('agent authentication tries another authorized signer after the first refuses to sign', async t => {
    const first = generateKey({ dir: tmpDir, name: 'refused' })
    const second = generateKey({ dir: tmpDir, name: 'accepted' })
    const agent = startAgent(first.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [second.keyPath], { env: agent.env })
    const { OpenSSHAgent } = require('@electerm/ssh2')
    const sign = OpenSSHAgent.prototype.sign
    const firstBlob = parseKey(first.publicKey).getPublicSSH()
    t.mock.method(OpenSSHAgent.prototype, 'sign', function (key, data, options, cb) {
      if (key.getPublicSSH().equals(firstBlob)) return cb(new Error('agent declined signing'))
      sign.call(this, key, data, options, cb)
    })
    const offers = []
    const server = await startServer(second.publicKey, {
      alternateKey: first.publicKey,
      onAuth: ctx => { if (ctx.method === 'publickey') offers.push([ctx.key.data, Boolean(ctx.signature)]) }
    })
    t.after(() => server.close())
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, sshAgent: agent.env.SSH_AUTH_SOCK, enableSsh: false }
    const term = await session(base, makeWs())
    term.kill()
    const secondBlob = parseKey(second.publicKey).getPublicSSH()
    assert.deepEqual(offers, [[firstBlob, false], [secondBlob, false], [secondBlob, true]])
    offers.length = 0
    await assert.rejects(session({ ...base, agentIdentity: first.publicKey }, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offers, [[firstBlob, false]])
  })

  test('two distinct agent keys can satisfy consecutive publickey factors', async t => {
    const first = generateKey({ dir: tmpDir, name: 'first' })
    const second = generateKey({ dir: tmpDir, name: 'second' })
    const agent = startAgent(first.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [second.keyPath], { env: agent.env })
    const signed = []
    const server = await startServer(first.publicKey, {
      secondKey: second.publicKey,
      onAuth: ctx => { if (ctx.signature) signed.push(ctx.key.data) }
    })
    t.after(() => server.close())
    for (const auth of [{}, { identityFiles: [first.keyPath + '.pub', second.keyPath + '.pub'] }]) {
      signed.length = 0
      const term = await session({
        ...auth, host: '127.0.0.1', port: server.port, username: USERNAME, sshAgent: agent.env.SSH_AUTH_SOCK, enableSsh: false
      }, makeWs())
      term.kill()
      assert.deepEqual(signed, [first, second].map(k => parseKey(k.publicKey).getPublicSSH()))
    }
    const pinned = {
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      sshAgent: agent.env.SSH_AUTH_SOCK,
      agentIdentity: first.publicKey,
      enableSsh: false
    }
    signed.length = 0
    await assert.rejects(session({ ...pinned, identityFiles: [first.keyPath + '.pub', second.keyPath + '.pub'] }, makeWs()))
    assert.deepEqual(signed, [parseKey(first.publicKey).getPublicSSH()])
    signed.length = 0
    const term = await session({ ...pinned, identityFiles: [first.keyPath + '.pub', second.keyPath] }, makeWs())
    term.kill()
    assert.deepEqual(signed, [first, second].map(k => parseKey(k.publicKey).getPublicSSH()))
  })

  test('an unrestricted agent waits for a configured encrypted PEM key before offering an unrelated signer', async t => {
    const selected = generateKey({ dir: tmpDir, name: 'selected', type: 'rsa', bits: 2048 })
    runCommand('ssh-keygen', ['-p', '-m', 'PEM', '-P', '', '-N', 'unlock', '-f', selected.keyPath])
    fs.unlinkSync(selected.keyPath + '.pub')
    const other = generateKey({ dir: tmpDir, name: 'other' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    const offers = []
    const server = await startServer(selected.publicKey, {
      alternateKey: other.publicKey,
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const term = await session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      enableSsh: false,
      sshAgent: agent.env.SSH_AUTH_SOCK,
      identitiesOnly: false,
      privateKeyPath: selected.keyPath
    }, makeWs({ answers: ['unlock'] }))
    term.kill()
    assert.deepEqual(offers, [parseKey(selected.publicKey).getPublicSSH()])
  })

  test('clearing a rotated bookmark key restores the enabled agent after reopening', async t => {
    const old = generateKey({ dir: tmpDir, name: 'old' })
    const rotated = generateKey({ dir: tmpDir, name: 'new' })
    const agent = startAgent(old.keyPath)
    t.after(() => agent.kill())
    const offers = []
    const server = await startServer(old.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const edited = savedSshAuthFields({ privateKeyPath: old.keyPath }, { privateKeyPath: rotated.keyPath })
    const reopened = JSON.parse(JSON.stringify(edited))
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, enableSsh: false, sshAgent: agent.env.SSH_AUTH_SOCK }
    await assert.rejects(session({ ...base, ...reopened }, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offers, [parseKey(rotated.publicKey).getPublicSSH()])
    offers.length = 0
    const cleared = savedSshAuthFields(reopened, { privateKeyPath: '' })
    const term = await session({ ...base, ...cleared }, makeWs())
    term.kill()
    assert.deepEqual(offers, [parseKey(old.publicKey).getPublicSSH()])
  })

  test('a rejected pinned signer is skipped when advancing to configured disk keys', async t => {
    const first = generateKey({ dir: tmpDir, name: 'pinned' })
    const second = generateKey({ dir: tmpDir, name: 'authorized' })
    const agent = startAgent(first.keyPath)
    t.after(() => agent.kill())
    const offers = []
    const server = await startServer(second.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const term = await session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      sshAgent: agent.env.SSH_AUTH_SOCK,
      agentIdentity: first.publicKey,
      identityFiles: [first.keyPath, second.keyPath],
      enableSsh: false
    }, makeWs())
    term.kill()
    assert.deepEqual(offers, [first, second].map(k => parseKey(k.publicKey).getPublicSSH()))
  })

  test('a matching agent key precedes an accepted password in both editor tabs, with password and file fallback', async t => {
    const selected = generateKey({ dir: tmpDir, name: 'selected' })
    const other = generateKey({ dir: tmpDir, name: 'other' })
    const agent = startAgent(other.keyPath)
    t.after(() => agent.kill())
    runCommand('ssh-add', [selected.keyPath], { env: agent.env })
    runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'locked', '-f', selected.keyPath])
    const attempts = []
    const server = await startServer(selected.publicKey, {
      methods: ['publickey', 'password'],
      acceptedPassword: 'saved',
      onAuth: ctx => attempts.push(ctx.key ? ctx.key.data : ctx.method)
    })
    t.after(() => server.close())
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, sshAgent: agent.env.SSH_AUTH_SOCK, enableSsh: false }
    const key = parseKey(selected.publicKey).getPublicSSH()
    const missing = generateKey({ dir: tmpDir, name: 'missing' })
    for (const authType of ['privateKey', 'password']) {
      for (const [settings, expected] of [
        [{ privateKeyPath: selected.keyPath, password: 'saved' }, ['none', key, key]],
        [{ privateKeyPath: selected.keyPath + '.pub', identityFiles: [other.keyPath + '.pub'], identitiesOnly: true, password: 'saved' }, ['none', key, key]],
        [{ agentIdentity: selected.publicKey, password: 'saved' }, ['none', key, key]],
        [{ agentIdentity: selected.publicKey, certificatePath: path.join(tmpDir, 'absent-cert.pub') }, ['none', key, key]],
        [{ privateKeyPath: selected.keyPath, passphrase: 'locked', certificatePath: path.join(tmpDir, 'absent-cert.pub'), useSshAgent: false }, ['none', key, key]],
        [{ agentIdentity: missing.publicKey, password: 'saved' }, ['none', 'password']],
        [{ agentIdentity: 'incomplete public key', password: 'saved' }, ['none', 'password']],
        [{ agentIdentity: '   ', sshAgent: path.join(tmpDir, 'missing.sock'), password: 'saved' }, ['none', 'password']],
        [{ agentIdentity: selected.publicKey, useSshAgent: false, password: 'saved' }, ['none', 'password']],
        [{ agentIdentity: missing.publicKey, privateKeyPath: selected.keyPath, passphrase: 'locked' }, ['none', key, key]]
      ]) {
        attempts.length = 0
        const term = await session({ ...base, authType, ...settings }, makeWs())
        term.kill()
        assert.deepEqual(attempts, expected)
      }
    }
  })

  test('an unavailable agent permits the server to request a saved password over keyboard-interactive', async t => {
    const methods = []
    const server = await startServer(undefined, {
      keyboardPassword: 'saved', methods: ['publickey', 'keyboard-interactive'], onAuth: ctx => methods.push(ctx.method)
    })
    t.after(() => server.close())
    const term = await session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      password: 'saved',
      authType: 'password',
      sshAgent: path.join(tmpDir, 'missing.sock'),
      enableSsh: false
    }, makeWs())
    term.kill()
    assert.deepEqual(methods, ['none', 'keyboard-interactive'])
  })

  test('a stale agent offers a custom-named disk key only when the bookmark selects it', async t => {
    const custom = generateKey({ dir: process.env.sshKeysPath, name: 'team-login' })
    const offers = []
    const server = await startServer(custom.publicKey, {
      onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
    })
    t.after(() => server.close())
    const options = {
      host: '127.0.0.1', port: server.port, username: USERNAME, enableSsh: false, useSshAgent: true, sshAgent: path.join(tmpDir, 'stale.sock')
    }
    await assert.rejects(session(options, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offers, [])
    const login = await session({ ...options, privateKeyPath: custom.keyPath }, makeWs())
    login.kill()
    assert.deepEqual(offers, [parseKey(custom.publicKey).getPublicSSH()])
  })

  test('a GUI login prompts for a locked file only after the server accepts its public key', async t => {
    const locked = generateKey({ dir: tmpDir, name: 'locked', passphrase: 'unlock' })
    const selected = generateKey({ dir: tmpDir, name: 'selected' })
    fs.unlinkSync(locked.keyPath + '.pub')
    for (const accepted of [selected, locked]) {
      const offers = []
      const prompts = []
      const server = await startServer(accepted.publicKey, {
        onAuth: ctx => { if (ctx.method === 'publickey' && !ctx.signature) offers.push(ctx.key.data) }
      })
      t.after(() => server.close())
      const term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        useSshAgent: false,
        identityFiles: [locked.keyPath, selected.keyPath],
        enableSsh: false
      }, makeWs({ answers: ['unlock'], onPrompt: () => prompts.push(offers.at(-1)) }))
      term.kill()
      assert.deepEqual(prompts, accepted === locked ? [parseKey(locked.publicKey).getPublicSSH()] : [])
    }
  })

  test('headless SSH skips a locked file and reports the missing passphrase if every file fails', async t => {
    const locked = generateKey({ dir: tmpDir, name: 'locked', passphrase: 'locked' })
    const selected = generateKey({ dir: tmpDir, name: 'headless' })
    const server = await startServer(selected.publicKey)
    t.after(() => server.close())
    const base = { host: '127.0.0.1', port: server.port, username: USERNAME, useSshAgent: false, enableSsh: false }
    // Trust this generated host before opening the same endpoint without a UI.
    const first = await session({ ...base, identityFiles: [selected.keyPath] }, makeWs())
    first.kill()
    const second = await session({ ...base, identityFiles: [locked.keyPath, selected.keyPath] })
    second.kill()
    const lockedServer = await startServer(locked.publicKey)
    t.after(() => lockedServer.close())
    const lockedOptions = { ...base, port: lockedServer.port, identityFiles: [locked.keyPath] }
    const trusted = await session(lockedOptions, makeWs({ answers: ['locked'] }))
    trusted.kill()
    await assert.rejects(session(lockedOptions), /interactive prompt for the passphrase/)
  })

  test('an empty or unavailable agent and rejected file preserve an accepted single-use password', async t => {
    const signingKey = generateKey({ dir: tmpDir, name: 'file-signing' })
    const wrong = generateKey({ dir: tmpDir, name: 'wrong' })
    const agent = startAgent()
    t.after(() => agent.kill())
    for (const socket of [agent.env.SSH_AUTH_SOCK, path.join(tmpDir, 'missing.sock')]) {
      const attempts = []
      const server = await startServer(signingKey.publicKey, {
        firstPassword: 'one-time factor',
        onAuth: ctx => attempts.push(ctx.method)
      })
      t.after(() => server.close())
      const term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: 'one-time factor',
        identityFiles: [wrong.keyPath, signingKey.keyPath],
        sshAgent: socket,
        readyTimeout: 3000,
        enableSsh: false
      }, makeWs())
      term.kill()
      assert.deepEqual(attempts, ['none', 'password', 'publickey', 'publickey', 'publickey'])
    }
  })

  test('restricted imports and pinned agent logins offer only the selected identity', async t => {
    let agent
    try {
      agent = startAgent()
    } catch (err) {
      if (err.code === 'ENOENT') return t.skip('ssh-agent not available')
      throw err
    }
    t.after(() => agent.kill())
    setEnv('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
    const other = generateKey({ dir: tmpDir, name: 'automation' })
    const selected = generateKey({ dir: tmpDir, name: 'personal' })
    runCommand('ssh-add', [other.keyPath, selected.keyPath], { env: agent.env })
    // The agent has the key, but the private key file is now encrypted.
    runCommand('ssh-keygen', ['-p', '-P', '', '-N', 'private', '-f', selected.keyPath])
    const configPath = path.join(tmpDir, 'config')
    const malformed = path.join(tmpDir, 'malformed.pub')
    fs.writeFileSync(malformed, 'invalid public key')
    fs.writeFileSync(configPath, [
      'Host example', '  HostName 127.0.0.1', 'Host *',
      '  IdentitiesOnly yes', '  IdentityFile ' + malformed, '  IdentityFile ' + selected.keyPath
    ].join('\n'))
    const [bookmark] = await require('../../app/lib/ssh-config')({ configPath, includeDefaultPaths: false })
    const offered = []
    const server = await startServer(selected.publicKey, {
      users: ['root', 'admin'],
      onAuth: ctx => {
        if (ctx.method === 'publickey') offered.push(ctx.key.data)
      }
    })
    t.after(() => server.close())
    const fallback = generateKey({ dir: tmpDir, name: 'fallback' })
    const interactiveAttempts = []
    const passwords = []
    const fileServer = await startServer(fallback.publicKey, {
      methods: ['publickey', 'password', 'keyboard-interactive'],
      onAuth: ctx => {
        if (ctx.method === 'password') passwords.push(ctx.password)
        if (ctx.method === 'keyboard-interactive') interactiveAttempts.push(ctx.username)
      }
    })
    t.after(() => fileServer.close())
    const publicOnly = path.join(tmpDir, 'public-only')
    fs.writeFileSync(publicOnly, other.publicKey)
    const fileSession = await session({
      ...bookmark,
      useSshAgent: true,
      sshAgent: path.join(tmpDir, 'stale.sock'),
      authType: undefined,
      password: 'expired',
      privateKeyPath: '',
      identityFiles: [tmpDir, path.join(tmpDir, 'absent'), publicOnly, other.keyPath, fallback.keyPath],
      host: '127.0.0.1',
      port: fileServer.port,
      username: USERNAME,
      enableSsh: false
    }, makeWs())
    fileSession.kill()
    assert.deepEqual(passwords, ['expired'])
    const padded = await session({
      host: '127.0.0.1',
      port: fileServer.port,
      username: USERNAME,
      enableSsh: false,
      sshAgent: path.join(tmpDir, 'stale.sock'),
      privateKeyPath: ' ' + fallback.keyPath + ' '
    }, makeWs())
    padded.kill()
    if (process.platform !== 'win32') {
      const literal = path.join(tmpDir, 'configured key ')
      fs.copyFileSync(fallback.keyPath, literal)
      const exact = await session({
        host: '127.0.0.1',
        port: fileServer.port,
        username: USERNAME,
        enableSsh: false,
        sshAgent: path.join(tmpDir, 'stale.sock'),
        privateKeyPath: literal,
        identityFiles: [literal]
      }, makeWs())
      exact.kill()
    }
    const standardKey = path.join(process.env.sshKeysPath, 'id_ed25519')
    fs.writeFileSync(standardKey, fallback.privateKey)
    const viaDefaultKey = await session({
      host: '127.0.0.1', port: fileServer.port, username: USERNAME, enableSsh: false
    }, makeWs())
    viaDefaultKey.kill()
    assert.deepEqual(interactiveAttempts, [])
    const bastionKeys = []
    const bastion = await startServer(other.publicKey, {
      forwardPort: server.port,
      onAuth: ctx => {
        if (ctx.method === 'publickey') bastionKeys.push(ctx.key.data)
      }
    })
    t.after(() => bastion.close())
    const jumpConfig = path.join(tmpDir, 'jump-config')
    fs.writeFileSync(jumpConfig, [
      'Host bastion', '  HostName 127.0.0.1', '  Port ' + bastion.port,
      '  User ' + USERNAME, '  IdentityFile ' + other.keyPath,
      '  IdentityAgent ' + agent.env.SSH_AUTH_SOCK,
      'Host target', '  HostName 127.0.0.1', '  Port ' + server.port,
      '  User admin', '  ProxyJump bastion', '  IdentityFile ' + selected.keyPath,
      'Host *', '  IdentitiesOnly yes'
    ].join('\n'))
    const imported = await require('../../app/lib/ssh-config')({ configPath: jumpConfig, includeDefaultPaths: false })
    const target = imported.find(b => b.title === 'target')
    assert.deepEqual(target.connectionHoppings[0].identityFiles, [other.keyPath])
    assert.equal(target.connectionHoppings[0].privateKey, undefined)
    const hopped = await session({ ...target, enableSsh: false }, makeWs())
    hopped.kill()
    assert.ok(bastionKeys.length)
    assert.ok(bastionKeys.every(key => key.equals(parseKey(other.publicKey).getPublicSSH())))
    assert.ok(offered.length)
    assert.ok(offered.every(key => key.equals(parseKey(selected.publicKey).getPublicSSH())))
    offered.length = 0
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const edited = savedSshAuthFields(bookmark, { ...bookmark, privateKeyPath: other.keyPath })
    bastionKeys.length = 0
    const direct = await session({
      ...edited, host: '127.0.0.1', port: bastion.port, username: USERNAME, enableSsh: false
    }, makeWs())
    direct.kill()
    assert.ok(bastionKeys.length)
    assert.ok(bastionKeys.every(key => key.equals(parseKey(other.publicKey).getPublicSSH())))
    const fingerprint = runCommand('ssh-keygen', ['-lf', selected.keyPath + '.pub']).split(' ')[1]
    fs.unlinkSync(selected.keyPath + '.pub')
    assert.equal(bookmark.privateKey, undefined)
    for (const [username, options] of [
      ['admin', bookmark], ['admin', bookmark],
      ['admin', { authType: 'privateKey', identitiesOnly: true, privateKeyPath: selected.keyPath }],
      ['admin', { authType: 'privateKey', privateKeyPath: selected.keyPath }],
      ['admin', { authType: 'profiles', privateKeyPath: selected.keyPath }],
      ['root', { agentIdentity: selected.publicKey }],
      ['root', { authType: 'password', agentIdentity: selected.publicKey }],
      ['admin', { authType: 'privateKey', agentIdentity: fingerprint }]
    ]) {
      const prompts = []
      const term = await session({
        ...options, host: '127.0.0.1', port: server.port, username, enableSsh: false
      }, makeWs({ onPrompt: prompt => prompts.push(prompt) }))
      assert.deepEqual(prompts, [])
      term.kill()
    }
    assert.ok(offered.length >= 4)
    assert.ok(offered.every(key => key.equals(parseKey(selected.publicKey).getPublicSSH())))
    offered.length = 0
    const unpinned = await session({
      host: '127.0.0.1', port: server.port, username: 'admin', enableSsh: false
    }, makeWs())
    unpinned.kill()
    offered.length = 0
    const missing = generateKey({ dir: tmpDir, name: 'missing' })
    await assert.rejects(session({
      host: '127.0.0.1',
      port: server.port,
      username: 'admin',
      agentIdentity: missing.publicKey
    }, makeWs()), { message: 'All configured authentication methods failed' })
    assert.deepEqual(offered, [])
  })

  // ── test 2 ─────────────────────────────────────────────────────────────────
  test(
    'agent auth works via implicit process.env.SSH_AUTH_SOCK (no explicit sshAgent option)',
    async (t) => {
      // The getAgent() method falls back to process.env.SSH_AUTH_SOCK when
      // initOptions.sshAgent is not set.  This covers the typical desktop
      // user who relies on a system-managed agent socket.

      let agent
      try {
        agent = startAgent()
      } catch (err) {
        if (err.code === 'ENOENT') {
          t.skip('ssh-agent / ssh-keygen not available')
          return
        }
        throw err
      }

      const agentKey = generateKey({ dir: tmpDir, name: 'implicit-agent-key' })
      runCommand('ssh-add', [agentKey.keyPath], { env: agent.env })

      // Expose the agent socket via the environment variable only – do NOT
      // set initOptions.sshAgent.
      setEnv('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
      setEnv('SSH_AGENT_PID', agent.env.SSH_AGENT_PID)

      const server = await startServer(agentKey.publicKey, { debug: true })
      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          // No sshAgent option – should discover SSH_AUTH_SOCK automatically
          useSshAgent: true,
          enableSsh: false,
          readyTimeout: 10000,
          debug: true
        }, makeWs({ debug: true }))

        assert.ok(term, 'session should resolve when implicit agent is used')
      } finally {
        term?.kill()
        await server.close()
        agent.kill()
      }
    }
  )

  // ── test 3 ─────────────────────────────────────────────────────────────────
  test(
    'exports.test (connection probe) returns true with SSH agent on a new host',
    async (t) => {
      // Before commit a357c4a3, exports.test() did not forward ws to the
      // TerminalSsh instance.  The host-key verifier added in 409f3291 calls
      // onKeyboardEvent() which sends a session-interactive event to ws and
      // then awaits a reply.  With ws === undefined the await never resolved,
      // causing the probe to hang.  This test would time out under that bug.

      let agent
      try {
        agent = startAgent()
      } catch (err) {
        if (err.code === 'ENOENT') {
          t.skip('ssh-agent / ssh-keygen not available')
          return
        }
        throw err
      }

      const agentKey = generateKey({ dir: tmpDir, name: 'probe-agent-key' })
      runCommand('ssh-add', [agentKey.keyPath], { env: agent.env })

      setEnv('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
      setEnv('SSH_AGENT_PID', agent.env.SSH_AGENT_PID)

      const server = await startServer(agentKey.publicKey, { debug: true })
      try {
        const ok = await sshTest({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          sshAgent: agent.env.SSH_AUTH_SOCK,
          useSshAgent: true,
          readyTimeout: 10000,
          debug: true
        }, makeWs({ debug: true })) // ws must be forwarded (fixed in a357c4a3)

        assert.equal(ok, true, 'sshTest should return true when agent auth succeeds')
      } finally {
        await server.close()
        agent.kill()
      }
    }
  )

  // ── test 4 ─────────────────────────────────────────────────────────────────
  test(
    'agent auth with a new host requires host-key confirmation and then succeeds',
    async (t) => {
      // Confirm that the host-key verification dialog (409f3291) does not
      // interfere with subsequent agent-based authentication.  A fresh HOME
      // dir is used so known_hosts starts empty.

      let agent
      try {
        agent = startAgent()
      } catch (err) {
        if (err.code === 'ENOENT') {
          t.skip('ssh-agent / ssh-keygen not available')
          return
        }
        throw err
      }

      const agentKey = generateKey({ dir: tmpDir, name: 'new-host-agent-key' })
      runCommand('ssh-add', [agentKey.keyPath], { env: agent.env })

      setEnv('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
      setEnv('SSH_AGENT_PID', agent.env.SSH_AGENT_PID)

      const server = await startServer(agentKey.publicKey, { debug: true })

      let confirmCount = 0
      const ws = {
        s (payload) {
          if (payload?.action !== 'session-interactive') return
          if (payload.options?.mode === 'confirm') {
            confirmCount++
            console.log('[ws] host-key confirm dialog received (#' + confirmCount + ')')
          } else {
            // Any non-confirm prompt during agent login is unexpected
            console.error('[ws] unexpected non-confirm prompt:', payload.options)
          }
        },
        once (handler) {
          queueMicrotask(() => handler({ results: ['trust'] }))
        },
        close () {}
      }

      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          sshAgent: agent.env.SSH_AUTH_SOCK,
          useSshAgent: true,
          enableSsh: false,
          readyTimeout: 10000,
          debug: true
        }, ws)

        assert.ok(term, 'session should resolve after trusting the host key')
        assert.equal(
          confirmCount,
          1,
          'exactly one host-key confirmation prompt should appear for a new host'
        )

        // Verify the host was saved to known_hosts
        const knownHostsPath = path.join(process.env.HOME, '.ssh', 'known_hosts')
        const knownHostsContent = fs.readFileSync(knownHostsPath, 'utf8')
        assert.match(
          knownHostsContent,
          /127\.0\.0\.1/,
          'server should be recorded in known_hosts after trusting'
        )
      } finally {
        term?.kill()
        await server.close()
        agent.kill()
      }
    }
  )
})
