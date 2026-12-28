process.env.NODE_ENV = 'development'

const { describe, test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { spawnSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { Client, Server, utils } = require('@electerm/ssh2')
const { session } = require('../../../src/app/server/session-ssh')
const log = require('../../../src/app/common/log')
const { waitFor } = require('../integration/lib/ssh-session-harness')
const { attachSftp } = require('../integration/lib/ssh-test-server')

const USERNAME = 'tester'
const PASSWORD = 'electerm-test'
const OTP = '123456'
const PASSPHRASE = 'electerm-passphrase'
// the one-line form: password and one-time code in a single answer (#4670)
const PASSCODE = `${PASSWORD} ${OTP}`

const HOST_KEY = utils.generateKeyPairSync('ed25519', {
  comment: 'electerm-test-host'
})

function parseKey (key, passphrase) {
  let parsed = utils.parseKey(key, passphrase)
  if (Array.isArray(parsed)) {
    parsed = parsed[0]
  }
  if (parsed instanceof Error) {
    throw parsed
  }
  return parsed
}

function matchesPublicKey (ctx, publicKey) {
  return Buffer.compare(
    parseKey(publicKey).getPublicSSH(),
    ctx.key.data
  ) === 0
}

function makeTmpDir () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-ssh-test-'))
}

function setEnvVar (name, value) {
  if (value === undefined) {
    delete process.env[name]
  } else {
    process.env[name] = value
  }
}

function runCommand (command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    ...options
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
  }
  return result.stdout
}

function generateClientKey ({ dir, name, type, passphrase, bits }) {
  const keyPath = path.join(dir, name)
  const args = ['-q', '-t', type]

  if (bits) {
    args.push('-b', String(bits))
  }

  args.push(
    '-N',
    passphrase || '',
    '-f',
    keyPath,
    '-C',
    `electerm-${name}`
  )

  runCommand('ssh-keygen', args)

  return {
    keyPath,
    privateKey: fs.readFileSync(keyPath, 'utf8'),
    publicKey: fs.readFileSync(`${keyPath}.pub`, 'utf8')
  }
}

/**
 * @param {function} authHandler
 * @param {number} [forwardTo] port to forward direct-tcpip channels to, which
 *   is what makes this server usable as a jump host
 * @param {function} [onSession] install channel handlers for this server
 */
async function startServer (authHandler, forwardTo, onSession) {
  const clients = new Set()
  const server = new Server({
    hostKeys: [HOST_KEY.private]
  }, (client) => {
    clients.add(client)
    const cleanup = () => clients.delete(client)

    client.on('close', cleanup)
    client.on('end', cleanup)
    client.on('authentication', (ctx) => {
      authHandler(ctx)
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const sshSession = accept()
        if (onSession) return onSession(sshSession)
        sshSession.on('env', (accept) => accept?.())
        sshSession.on('pty', (accept) => accept())
        sshSession.on('shell', (accept) => {
          const stream = accept()
          stream.write('electerm ready\n')
        })
      })
      if (forwardTo) {
        client.on('tcpip', (accept) => {
          const stream = accept()
          const sock = net.connect(forwardTo, '127.0.0.1')
          sock.on('error', () => stream.end())
          stream.pipe(sock)
          sock.pipe(stream)
        })
      }
    })
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  return {
    port: server.address().port,
    clients,
    async close () {
      for (const client of clients) {
        client.end()
      }
      await new Promise((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err)
          } else {
            resolve()
          }
        })
      })
    }
  }
}

function createPromptWs (promptResponder, options = {}) {
  const {
    includeConfirmPrompts = false,
    defaultConfirmResponse = ['trust'],
    // a human needs a moment to type. Answering in a microtask hides the fact
    // that the socket of the failed attempt closes *after* the prompt went up.
    answerDelay = 0
  } = options
  const prompts = []
  let pendingOptions
  return {
    prompts,
    sent: [],
    s (payload) {
      if (payload && payload.action) {
        this.sent.push(payload)
      }
      if (payload && payload.action === 'session-interactive') {
        pendingOptions = payload.options
        if (includeConfirmPrompts || payload.options?.mode !== 'confirm') {
          prompts.push(payload.options)
        }
      }
    },
    once (handler) {
      const currentOptions = pendingOptions
      const isConfirm = currentOptions?.mode === 'confirm' && !includeConfirmPrompts
      const results = isConfirm
        ? defaultConfirmResponse
        : promptResponder(currentOptions, prompts)
      if (answerDelay && !isConfirm) {
        setTimeout(() => handler({ results }), answerDelay)
      } else {
        queueMicrotask(() => handler({ results }))
      }
      return () => {}
    },
    close () {}
  }
}

/**
 * Records every message and never answers a prompt - the user walked away from
 * the dialog. `session-interactive-close` is how the session takes that dialog
 * down again once the attempt it belongs to is over (#4634).
 */
function createUnansweredPromptWs () {
  const sent = []
  return {
    sent,
    s (payload) {
      sent.push(payload)
    },
    once () {},
    close () {}
  }
}

function sentOf (ws, action) {
  return ws.sent.filter(d => d && d.action === action)
}

function publicKeyOnlyAuth (publicKey) {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['publickey'])
    }
    if (ctx.method === 'publickey' && ctx.username === USERNAME && matchesPublicKey(ctx, publicKey)) {
      return ctx.accept()
    }
    return ctx.reject(['publickey'])
  }
}

function sameRoundKeyboardInteractiveAuth () {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['keyboard-interactive'])
    }
    if (ctx.method === 'keyboard-interactive' && ctx.username === USERNAME) {
      return ctx.prompt([
        { prompt: 'Password:', echo: false },
        { prompt: 'Verification code:', echo: false }
      ], 'electerm-test', 'same-round otp', (responses) => {
        if (responses[0] === PASSWORD && responses[1] === OTP) {
          ctx.accept()
        } else {
          ctx.reject(['keyboard-interactive'])
        }
      })
    }
    return ctx.reject(['keyboard-interactive'])
  }
}

function splitRoundKeyboardInteractiveAuth (rounds = []) {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['keyboard-interactive'])
    }
    if (ctx.method === 'keyboard-interactive' && ctx.username === USERNAME) {
      rounds.push('otp')
      return ctx.prompt([
        { prompt: 'Verification code:', echo: false }
      ], 'electerm-test', 'otp round', (otpResponses) => {
        if (otpResponses[0] !== OTP) {
          return ctx.reject(['keyboard-interactive'])
        }
        rounds.push('password')
        ctx.prompt([
          { prompt: 'Password:', echo: false }
        ], 'electerm-test', 'password round', (passwordResponses) => {
          if (passwordResponses[0] === PASSWORD) {
            ctx.accept()
          } else {
            ctx.reject(['keyboard-interactive'])
          }
        })
      })
    }
    return ctx.reject(['keyboard-interactive'])
  }
}

/**
 * Bastion shape that leaves the prompt label empty and puts the question in the
 * keyboard-interactive name/instructions instead, and does not set the SSH
 * partial-success flag after the password round (Aliyun's own gateway behaves
 * like this). The hidden prompt here is the SMS code, not the password.
 */
function emptyLabelOtpAuth (rounds = []) {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['password', 'keyboard-interactive'])
    }
    if (ctx.method === 'password' && ctx.username === USERNAME) {
      rounds.push('password')
      return ctx.password === PASSWORD
        ? ctx.reject(['keyboard-interactive'])
        : ctx.reject(['password', 'keyboard-interactive'])
    }
    if (ctx.method === 'keyboard-interactive' && ctx.username === USERNAME) {
      rounds.push('otp')
      return ctx.prompt(
        [{ prompt: '', echo: false }],
        'Two-Step Verification required',
        'Please Input Mfa Code (SMS)',
        (responses) => {
          if (responses[0] === OTP) {
            ctx.accept()
          } else {
            ctx.reject(['keyboard-interactive'])
          }
        }
      )
    }
    return ctx.reject(['password', 'keyboard-interactive'])
  }
}

/**
 * Same label-less prompt, but the question really is the password
 * (commit 6106cfde added the auto-fill for exactly this).
 */
function emptyLabelPasswordAuth () {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['keyboard-interactive'])
    }
    if (ctx.method === 'keyboard-interactive' && ctx.username === USERNAME) {
      return ctx.prompt(
        [{ prompt: '', echo: false }],
        'Password authentication',
        '',
        (responses) => {
          if (responses[0] === PASSWORD) {
            ctx.accept()
          } else {
            ctx.reject(['keyboard-interactive'])
          }
        }
      )
    }
    return ctx.reject(['keyboard-interactive'])
  }
}

/**
 * Password auth only, no keyboard-interactive: a bookmark with no saved
 * password gets its prompt from the retry chain (after the first attempt was
 * rejected for having no password at all), not from a live connection (#4646).
 */
function passwordOnlyAuth () {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['password'])
    }
    if (ctx.method === 'password' && ctx.username === USERNAME && ctx.password === PASSWORD) {
      return ctx.accept()
    }
    return ctx.reject(['password'])
  }
}

function passwordSessionOptions (port) {
  return {
    host: '127.0.0.1',
    port,
    username: USERNAME,
    password: PASSWORD,
    useSshAgent: false,
    readyTimeout: 5000,
    enableSsh: false
  }
}

/**
 * HPC shape behind #4670: one hidden prompt that asks for the password and the
 * second factor together, answered as `"<password> <code>"`, and the code is
 * single use - once accepted it can never be used again (the connection test
 * spends it, so the session that follows replays a dead string).
 */
function oneTimePasscodeAuth (state) {
  return (ctx) => {
    if (ctx.method === 'none') {
      return ctx.reject(['keyboard-interactive'])
    }
    if (ctx.method === 'keyboard-interactive' && ctx.username === USERNAME) {
      state.rounds++
      return ctx.prompt([
        { prompt: 'Password (password + verification code):', echo: false }
      ], (responses) => {
        const answer = responses[0]
        if (state.used.has(answer)) {
          state.rejected.push(answer)
          return ctx.reject(['keyboard-interactive'])
        }
        const [pass, code] = String(answer).split(' ')
        if (pass === PASSWORD && /^\d{6}$/.test(code)) {
          state.used.add(answer)
          return ctx.accept()
        }
        ctx.reject(['keyboard-interactive'])
      })
    }
    return ctx.reject(['keyboard-interactive'])
  }
}

function startAgent () {
  const socketPath = path.join(os.tmpdir(), `ea-${process.pid}-${Date.now()}.sock`)
  const output = runCommand('ssh-agent', ['-a', socketPath, '-s'])
  const sock = output.match(/SSH_AUTH_SOCK=([^;]+)/)
  const pid = output.match(/SSH_AGENT_PID=([^;]+)/)

  if (!sock || !pid) {
    throw new Error(`Unable to parse ssh-agent output: ${output}`)
  }

  const env = {
    ...process.env,
    SSH_AUTH_SOCK: sock[1],
    SSH_AGENT_PID: pid[1]
  }

  return {
    env,
    kill () {
      runCommand('ssh-agent', ['-k'], { env })
    }
  }
}

describe('session-ssh auth flows', () => {
  let tmpDir
  let oldEnv

  beforeEach(() => {
    tmpDir = makeTmpDir()
    oldEnv = {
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

    setEnvVar('HOME', homeDir)
    setEnvVar('USERPROFILE', homeDir)
    setEnvVar('SSH_AUTH_SOCK', undefined)
    setEnvVar('SSH_AGENT_PID', undefined)
    setEnvVar('sshKeysPath', sshKeysDir)
  })

  afterEach(() => {
    setEnvVar('HOME', oldEnv.HOME)
    setEnvVar('USERPROFILE', oldEnv.USERPROFILE)
    setEnvVar('SSH_AUTH_SOCK', oldEnv.SSH_AUTH_SOCK)
    setEnvVar('SSH_AGENT_PID', oldEnv.SSH_AGENT_PID)
    setEnvVar('sshKeysPath', oldEnv.sshKeysPath)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  test('a non-Error transport rejection reaches the caller unchanged', async t => {
    const failure = { code: 'TRANSPORT_UNAVAILABLE' }
    t.mock.method(Client.prototype, 'connect', () => { throw failure })
    await assert.rejects(session(passwordSessionOptions(22)), reason => reason === failure)
  })

  test('a late file panel request reports the SSH disconnect after shell exit', async t => {
    const { Sftp } = require('../../app/server/session-sftp')
    const server = await startServer(ctx => ctx.accept())
    t.after(() => server.close())
    const term = await session({
      ...passwordSessionOptions(server.port), enableSsh: true
    }, createPromptWs(() => []))
    const files = new Sftp({ terminalId: term.pid })
    term.kill()
    await assert.rejects(files.connect({ terminalId: term.pid }), {
      message: 'SSH session disconnected'
    })
  })

  test('a file panel handshake failure leaves the original SSH shell usable', { timeout: 12000 }, async () => {
    const { Sftp } = require('../../app/server/session-sftp')
    let mode = 'banner'
    const server = await startServer(ctx => ctx.accept(), undefined, channel => {
      channel.on('pty', accept => accept())
      channel.on('shell', accept => {
        const stream = accept()
        stream.on('data', data => stream.write(data))
      })
      channel.on('exec', (accept, reject, { command }) => {
        const stream = accept()
        if (mode === 'banner' || mode === 'malformed' || mode === 'silent-noisy') stream.write('starting shell\n')
        if (command.startsWith('echo ')) stream.write(command.slice(5) + '\n')
        else if (command === "readlink -f '.'") stream.write('/home/tester\n')
        stream.exit(0)
        stream.end()
      })
      channel.on('sftp', (accept, reject) => {
        if (mode.startsWith('silent')) return
        if (mode === 'refused') return reject()
        const subsystem = accept()
        if (mode === 'native') return attachSftp(subsystem, tmpDir)
        if (mode === 'malformed') {
          // VERSION 3 followed by an incomplete extension.
          subsystem._protocol.channelData(subsystem.outgoing.id, Buffer.from([0, 0, 0, 6, 2, 0, 0, 0, 3, 0]))
          return
        }
        // An external subsystem wrapper prints to stdout before sftp-server.
        for (const text of ['s', 'tar', 'ting sftp\n']) {
          subsystem._protocol.channelData(subsystem.outgoing.id, Buffer.from(text))
        }
      })
    })
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), username: 'root', password: '', enableSsh: true
      }, createPromptWs(() => []))
      for (mode of ['banner', 'subsystem-banner', 'malformed', 'silent', 'silent-noisy', 'native', 'refused']) {
        const files = new Sftp({})
        try {
          const opening = files.connect({ terminalId: term.pid, readyTimeout: mode.startsWith('silent') ? 250 : 3000 })
          if (mode === 'banner') await assert.rejects(opening, /Invalid SFTP handshake.*Packet length 1937006962 exceeds max length/)
          else if (mode === 'malformed') await assert.rejects(opening, /Malformed VERSION packet/)
          else if (mode === 'silent-noisy') await assert.rejects(opening, /SFTP handshake timed out/)
          else {
            await opening
            assert.equal(!!files.isSshFsFallback, mode !== 'native')
            if (mode === 'native') assert.ok(Array.isArray(await files.list('/')))
            else assert.equal(await files.getHomeDir(), '/home/tester')
          }
        } finally {
          files.kill()
        }
        const echo = once(term.channel, 'data')
        term.write('still connected')
        assert.equal((await echo)[0].toString(), 'still connected')
      }
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('local key discovery skips an OpenSSH certificate alongside its identity', async t => {
    const key = utils.generateKeyPairSync('ed25519')
    const keyPath = path.join(process.env.sshKeysPath, 'id_ed25519')
    fs.writeFileSync(keyPath, key.private)
    fs.writeFileSync(keyPath + '.pub', key.public)
    fs.writeFileSync(keyPath + '-cert.pub', 'certificate fixture')
    const server = await startServer(passwordOnlyAuth())
    try {
      const warn = t.mock.method(log, 'warn', () => {})
      const options = { ...passwordSessionOptions(server.port), password: undefined }
      await assert.rejects(session(options, createPromptWs(() => [''])), /authentication methods failed/i)
      assert.ok(!warn.mock.calls.some(call => call.arguments.includes(keyPath + '-cert')))
    } finally {
      await server.close()
    }
  })

  test('attaches an explicit certificate path to an automatically discovered signing key', async t => {
    const key = utils.generateKeyPairSync('ed25519')
    const keyPath = path.join(process.env.sshKeysPath, 'selected')
    const certificatePath = path.join(tmpDir, 'certificate.pub')
    fs.writeFileSync(keyPath, key.private)
    fs.writeFileSync(keyPath + '.pub', key.public)
    fs.writeFileSync(certificatePath, 'certificate fixture')
    const observed = new Error('captured ssh2 configuration')
    const connect = t.mock.method(Client.prototype, 'connect', () => { throw observed })
    await assert.rejects(session({
      ...passwordSessionOptions(22), password: undefined, certificatePath
    }), err => err === observed)
    assert.deepEqual(connect.mock.calls[0].arguments[0].signingFiles, [keyPath])
    assert.equal(connect.mock.calls[0].arguments[0].certificate, 'certificate fixture')
  })

  test('connects with an rsa key protected by a passphrase', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'rsa-passphrase',
      type: 'rsa',
      bits: 2048,
      passphrase: PASSPHRASE
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => {
      throw new Error('explicit passphrase login should not prompt')
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        passphrase: PASSPHRASE,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 0)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('connects with an ed25519 key protected by a passphrase', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-passphrase',
      type: 'ed25519',
      passphrase: PASSPHRASE
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => {
      throw new Error('explicit passphrase login should not prompt')
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        passphrase: PASSPHRASE,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 0)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('connects with a key given as a file path only', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-path-only',
      type: 'ed25519'
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    // a prompt here means the key was never read: no publickey method was
    // offered, so the session fell back to asking for a password
    const ws = createPromptWs(() => [])

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        // no privateKey content at all - this is the whole point of the field
        privateKeyPath: keyPair.keyPath,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 0)
      assert.equal(term.connectOptions.privateKey, keyPair.privateKey)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('expands ~ in the key file path', async () => {
    const sshDir = path.join(process.env.HOME, '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    const keyPair = generateClientKey({
      dir: sshDir,
      name: 'ed25519-home',
      type: 'ed25519'
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => [])

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKeyPath: '~/.ssh/ed25519-home',
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 0)
      assert.equal(term.connectOptions.privateKey, keyPair.privateKey)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('key content wins over key path when both are set', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-content-wins',
      type: 'ed25519'
    })
    // a real, well-formed key - just not the one this server trusts, so using
    // it instead of the content fails the login instead of being ignored
    const otherKey = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-not-trusted',
      type: 'ed25519'
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => [])

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        privateKeyPath: otherKey.keyPath,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 0)
      assert.equal(term.connectOptions.privateKey, keyPair.privateKey)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('fails with the real reason when the key file cannot be read', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-missing-file',
      type: 'ed25519'
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => [])

    let err
    try {
      await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKeyPath: path.join(tmpDir, 'no-such-key-file'),
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)
    } catch (e) {
      err = e
    } finally {
      await server.close()
    }

    assert.ok(err, 'connecting with an unreadable key file should fail')
    assert.match(err.message, /cannot read privateKey file/)
  })

  // the form hides the key fields for auth type password, so a key path
  // left in the bookmark can not be cleared there; a blank one comes from
  // imports (MobaXterm writes " " for "no key")
  for (const [name, keyPath] of [
    ['a blank key path', ' '],
    ['an unreadable key path with auth type password', 'no-such-key-file']
  ]) {
    test(`password login works with ${name}`, async () => {
      const server = await startServer(passwordOnlyAuth())
      const ws = createPromptWs(() => [])
      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          password: PASSWORD,
          authType: 'password',
          privateKeyPath: keyPath === ' ' ? ' ' : path.join(tmpDir, keyPath),
          useSshAgent: false,
          enableSsh: false,
          readyTimeout: 5000
        }, ws)
        assert.ok(term, 'session should be established')
      } finally {
        term && term.kill()
        await server.close()
      }
    })
  }

  // authType only decides which inputs the form shows - it is not a statement
  // about what the connection holds, and an imported bookmark need not carry
  // one at all. A saved password is a credential, so a stale key path is
  // skipped whatever the bookmark calls its auth type, including 'profiles'
  // (which resolves the credentials but keeps the bookmark's own key path) and
  // 'privateKey' (the form shows the key fields, but the password is still
  // there and the auth handler tries it first anyway).
  for (const [name, authType] of [
    ['profile auth', 'profiles'],
    ['auth type privateKey', 'privateKey'],
    ['no auth type', undefined]
  ]) {
    test(`password login works with a stale key path under ${name}`, async () => {
      const server = await startServer(passwordOnlyAuth())
      const ws = createPromptWs(() => [])
      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          password: PASSWORD,
          authType,
          privateKeyPath: path.join(tmpDir, 'no-such-key-file'),
          useSshAgent: false,
          enableSsh: false,
          readyTimeout: 5000
        }, ws)
        assert.ok(term, 'session should be established')
      } finally {
        term && term.kill()
        await server.close()
      }
    })
  }

  // the other side of the gate: no password saved means the key is the only
  // credential there is, so its absence is worth failing on - with the file
  // named, instead of a bare "All configured authentication methods failed"
  test('fails with the real reason when the key is the only credential', async () => {
    const server = await startServer(passwordOnlyAuth())
    const ws = createPromptWs(() => [])
    let err
    try {
      await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        authType: 'privateKey',
        privateKeyPath: path.join(tmpDir, 'no-such-key-file'),
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)
    } catch (e) {
      err = e
    } finally {
      await server.close()
    }
    assert.ok(err, 'the key was the only credential, so its absence should fail the login')
    assert.match(err.message, /cannot read privateKey file/)
  })

  // a hopping session resolves one connection per hop, and adjustConnectionOrder()
  // promotes the first hop into initOptions and turns the target into the last
  // hop: each of them has to be judged on its own credentials, not on the
  // target's (which is all the connection order used to leave behind)
  test('password login through a jump host ignores a stale key path on the target', async () => {
    const target = await startServer(passwordOnlyAuth())
    const hop = await startServer(passwordOnlyAuth(), target.port)
    const ws = createPromptWs(() => [])
    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: target.port,
        username: USERNAME,
        password: PASSWORD,
        authType: 'password',
        privateKeyPath: path.join(tmpDir, 'no-such-key-file'),
        hasHopping: true,
        connectionHoppings: [{
          host: '127.0.0.1',
          port: hop.port,
          username: USERNAME,
          password: PASSWORD,
          authType: 'password'
        }],
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)
      assert.ok(term, 'session should be established through the jump host')
    } finally {
      term && term.kill()
      await hop.close()
      await target.close()
    }
  })

  test('a jump host key path is judged by the jump host own credentials', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'ed25519-hop-target',
      type: 'ed25519'
    })
    const target = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const hop = await startServer(passwordOnlyAuth(), target.port)
    const ws = createPromptWs(() => [])
    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: target.port,
        username: USERNAME,
        // a path, not the content: key content would win over the hop's path
        // below and hide the bug this test is about
        privateKeyPath: keyPair.keyPath,
        authType: 'privateKey',
        hasHopping: true,
        connectionHoppings: [{
          host: '127.0.0.1',
          port: hop.port,
          username: USERNAME,
          password: PASSWORD,
          // the hop logs in with a password, so its own leftover key path is
          // none of its business - it used to be judged by the target's
          // settings and failed the whole session before reaching the target
          privateKeyPath: path.join(tmpDir, 'no-such-hop-key-file')
        }],
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)
      assert.ok(term, 'the hop should log in with its password')
    } finally {
      term && term.kill()
      await hop.close()
      await target.close()
    }
  })

  test('asks for a missing username even when a password is saved', async () => {
    const server = await startServer(passwordOnlyAuth())
    const ws = createPromptWs(options => options.name === 'username' ? [USERNAME] : [])
    let term
    try {
      term = await session({ ...passwordSessionOptions(server.port), username: '' }, ws)
      assert.deepEqual(ws.prompts.map(p => p.name), ['username'])
      assert.equal(ws.prompts[0].prompts[0].echo, true)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a headless session fails when a rejected password requires a prompt', async () => {
    const server = await startServer(passwordOnlyAuth())
    try {
      const options = passwordSessionOptions(server.port)
      // Trust the fixture so the headless login reaches password authentication.
      const first = await session(options, createPromptWs(() => []))
      first.kill()
      await assert.rejects(session({ ...options, password: 'expired' }), /requires an interactive prompt/)
      await waitFor(() => server.clients.size === 0)
    } finally {
      await server.close()
    }
  })

  test('a reusable hopping bookmark keeps its target password off the jump host', async () => {
    const target = await startServer(passwordOnlyAuth())
    const hopPasswords = []
    const hop = await startServer(ctx => {
      if (ctx.method === 'password') {
        hopPasswords.push(ctx.password)
        if (ctx.password === 'jump-password') return ctx.accept()
      }
      ctx.reject(['password'])
    }, target.port)
    const bookmark = {
      ...passwordSessionOptions(target.port),
      hasHopping: true,
      connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME }]
    }
    const original = JSON.parse(JSON.stringify(bookmark))
    try {
      for (let i = 0; i < 2; i++) {
        const ws = createPromptWs(() => ['jump-password'])
        const term = await session(bookmark, ws)
        try {
          assert.deepEqual(hopPasswords, Array(i + 1).fill('jump-password'))
          assert.equal(ws.prompts.length, 1)
          assert.deepEqual(bookmark, original)
        } finally {
          term.kill()
        }
      }
    } finally {
      await hop.close()
      await target.close()
    }
  })

  test('a target with no saved password asks for its own keyboard-interactive answer', async () => {
    const answers = []
    let sftpRequests = 0
    const target = await startServer(ctx => {
      if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
      ctx.prompt([{ prompt: 'Password:', echo: false }], responses => {
        answers.push(...responses)
        if (responses[0] === 'target-password') return ctx.accept()
        ctx.reject(['keyboard-interactive'])
      })
    })
    const hop = await startServer(passwordOnlyAuth(), target.port, sshSession => {
      // An empty key directory on the bastion leaves keyboard-interactive as
      // the only credential source for the destination.
      sshSession.on('exec', accept => {
        const stream = accept()
        stream.exit(0)
        stream.end()
      })
      sshSession.on('sftp', (accept, reject) => { sftpRequests++; reject() })
    })
    const ws = createPromptWs(() => ['target-password'])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(target.port),
        password: undefined,
        hasHopping: true,
        connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
      }, ws)
      assert.deepEqual(answers, ['target-password'])
      assert.equal(ws.prompts.length, 1)
      assert.equal(sftpRequests, 0)
    } finally {
      term?.kill()
      await hop.close()
      await target.close()
    }
  })

  // #3827: OpenSSH advertises only the next required method. A public key
  // probe does not complete a factor until the client signs on that connection.
  const savedCredentials = {
    'both saved': { hasKey: true, hasPassword: true },
    'only a password': { hasPassword: true },
    'only a key': { hasKey: true },
    'an encrypted inline key': { hasKey: true, encrypted: true },
    'an encrypted key file': { hasKey: true, encrypted: true, fromFile: true },
    'an inline destination key through a jump host': { hasKey: true, viaHop: true },
    'an encrypted destination key file through a jump host': { hasKey: true, encrypted: true, fromFile: true, viaHop: true },
    'neither saved': {},
    'a password saved after key discovery': { hasPassword: true, discoverSshKeysWithPassword: true }
  }
  for (const order of [['publickey', 'password'], ['password', 'publickey']]) {
    for (const [name, credentials] of Object.entries(savedCredentials)) {
      test(`AuthenticationMethods ${order} with ${name}`, async t => {
        const { hasKey, hasPassword, discoverSshKeysWithPassword, encrypted, fromFile } = credentials
        const key = utils.generateKeyPairSync('ed25519', encrypted ? { cipher: 'aes256-ctr', passphrase: PASSPHRASE } : {})
        const file = fromFile ? path.join(tmpDir, 'selected') : path.join(process.env.sshKeysPath, 'id_ed25519')
        if (fromFile || !hasKey) {
          fs.writeFileSync(file, key.private)
          // Standard identities also work without a companion public file.
          if (!hasPassword) fs.writeFileSync(file + '.pub', key.public)
        }
        let stage = 0
        const accepted = []
        const server = await startServer(ctx => {
          if (ctx.method === 'none') stage = 0
          if (ctx.method !== order[stage]) return ctx.reject([order[stage]])
          if (ctx.method === 'publickey') {
            if (!matchesPublicKey(ctx, key.public)) return ctx.reject(['publickey'])
            if (!ctx.signature) return ctx.accept()
          } else if (ctx.password !== PASSWORD) return ctx.reject(['password'])
          accepted.push(ctx.method)
          if (++stage === order.length) return ctx.accept()
          ctx.reject([order[stage]], true)
        })
        t.after(() => server.close())
        const hops = []
        if (credentials.viaHop) {
          const hop = await startServer(ctx => {
            if (ctx.method === 'password' && ctx.password === 'jump-password') return ctx.accept()
            ctx.reject(['password'])
          }, server.port)
          t.after(() => hop.close())
          hops.push({ host: '127.0.0.1', port: hop.port, username: USERNAME, password: 'jump-password' })
        }
        const ws = createPromptWs(options => [options.prompts[0].prompt === 'passphrase' ? PASSPHRASE : PASSWORD])
        const term = await session({
          ...passwordSessionOptions(server.port),
          hasHopping: !!hops.length,
          connectionHoppings: hops,
          discoverSshKeysWithPassword,
          password: hasPassword ? PASSWORD : '',
          privateKey: hasKey && !fromFile ? key.private : '',
          privateKeyPath: fromFile ? file : ''
        }, ws)
        term.kill()
        assert.deepEqual(accepted, order)
        const expected = hasPassword ? [] : ['password']
        if (encrypted) expected.push('passphrase')
        assert.deepEqual(ws.prompts.map(p => p.prompts[0].prompt).sort(), expected.sort())
      })
    }
  }

  test('a password correction keeps the accepted encrypted key and is bounded', async t => {
    const key = utils.generateKeyPairSync('ed25519', { cipher: 'aes256-ctr', passphrase: PASSPHRASE })
    fs.writeFileSync(path.join(process.env.sshKeysPath, 'id_ed25519'), key.private)
    let signed
    let signatures = 0
    const server = await startServer(ctx => {
      if (ctx.method === 'none') signed = false
      if (!signed && ctx.method === 'publickey' && matchesPublicKey(ctx, key.public)) {
        if (!ctx.signature) return ctx.accept()
        signed = true
        signatures++
        return ctx.reject(['password'], true)
      }
      if (signed && ctx.method === 'password' && ctx.password === PASSWORD) return ctx.accept()
      ctx.reject([signed ? 'password' : 'publickey'])
    })
    t.after(() => server.close())
    for (const correction of [PASSWORD, 'still wrong']) {
      const before = signatures
      let answers = 0
      const ws = createPromptWs(options => {
        if (options.prompts[0].prompt === 'passphrase') return [PASSPHRASE]
        return [answers++ === 0 ? 'typo' : correction]
      })
      const login = session({ ...passwordSessionOptions(server.port), password: '' }, ws)
      if (correction === PASSWORD) (await login).kill()
      else await assert.rejects(login, /authentication methods failed/i)
      assert.equal(signatures, before + 1)
      assert.deepEqual(ws.prompts.map(p => p.prompts[0].prompt), ['passphrase', 'password', 'password'])
    }
  })

  test('a rejected key does not restart an accepted password factor', async t => {
    const key = utils.generateKeyPairSync('ed25519')
    fs.writeFileSync(path.join(process.env.sshKeysPath, 'id_ed25519'), key.private)
    const methods = []
    const server = await startServer(ctx => {
      methods.push(ctx.method)
      if (ctx.method === 'none') return ctx.reject(['password'])
      if (ctx.method === 'password' && ctx.password === PASSWORD) return ctx.reject(['publickey'], true)
      ctx.reject(['publickey'])
    })
    t.after(() => server.close())
    const ws = createPromptWs(() => [PASSWORD])
    await assert.rejects(session(passwordSessionOptions(server.port), ws), /authentication methods failed/i)
    assert.deepEqual(methods, ['none', 'password', 'publickey'])
    assert.equal(ws.prompts.length, 0)
  })

  test('a key-only rejection never asks for a password or repeats the default key', async t => {
    const key = utils.generateKeyPairSync('ed25519')
    const file = path.join(process.env.sshKeysPath, 'id_ed25519')
    fs.writeFileSync(file, key.private)
    fs.writeFileSync(file + '.pub', key.public)
    const methods = []
    const server = await startServer(ctx => {
      methods.push(ctx.method)
      ctx.reject(['publickey'])
    })
    t.after(() => server.close())
    const ws = createPromptWs(() => [PASSWORD])
    const options = { ...passwordSessionOptions(server.port), password: '' }
    await assert.rejects(session(options, ws), /authentication methods failed/i)
    assert.deepEqual(methods, ['none', 'publickey'])
    assert.equal(ws.prompts.length, 0)
  })

  test('required publickey respects explicit identities and skips unrelated files with a saved password', async t => {
    const key = utils.generateKeyPairSync('ed25519')
    const offers = []
    const server = await startServer(ctx => {
      if (ctx.method === 'publickey') offers.push(ctx.key.data)
      ctx.reject(['publickey'])
    })
    t.after(() => server.close())

    const custom = path.join(process.env.sshKeysPath, 'unrelated')
    fs.writeFileSync(custom, key.private)
    fs.writeFileSync(custom + '.pub', key.public)
    const options = passwordSessionOptions(server.port)
    const ws = createPromptWs(() => [''])
    await assert.rejects(session(options, ws), /authentication methods failed/i)
    assert.equal(ws.prompts.length, 0, 'the server only accepts keys at this stage')
    assert.equal(offers.length, 0)

    fs.writeFileSync(path.join(process.env.sshKeysPath, 'id_ed25519'), key.private)
    const restricted = { ...options, identitiesOnly: true, identityFiles: ['none'] }
    await assert.rejects(session(restricted, createPromptWs(() => [''])), /authentication methods failed/i)
    assert.equal(offers.length, 0)
  })

  test('a saved second-factor password still permits local and jump-host key discovery', async t => {
    const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    let accountPassword = PASSWORD
    const key = utils.generateKeyPairSync('ed25519')
    const file = path.join(process.env.sshKeysPath, 'id_ed25519')
    fs.writeFileSync(file, key.private)
    fs.writeFileSync(file + '.pub', key.public)
    let eitherOrder = false
    let signed = false
    let passwordAccepted = false
    let connections = 0
    let offers = 0
    let keyboardAttempts = 0
    const target = await startServer(ctx => {
      if (ctx.method === 'none') {
        signed = false
        passwordAccepted = false
        connections++
      }
      if (ctx.method === 'keyboard-interactive') keyboardAttempts++
      if (ctx.method === 'publickey') offers++
      if (ctx.method === 'publickey' && matchesPublicKey(ctx, key.public)) {
        if (!ctx.signature || passwordAccepted) return ctx.accept()
        signed = true
        return ctx.reject(['password'], true)
      }
      if (ctx.method === 'password' && ctx.password === accountPassword) {
        if (signed) return ctx.accept()
        if (eitherOrder) {
          passwordAccepted = true
          return ctx.reject(['publickey', 'keyboard-interactive'], true)
        }
      }
      return ctx.reject(eitherOrder ? ['publickey', 'password', 'keyboard-interactive'] : ['publickey', 'keyboard-interactive'])
    })
    t.after(() => target.close())
    const hop = await startServer(passwordOnlyAuth(), target.port, sshSession => {
      sshSession.on('exec', (accept, reject, { command }) => {
        accept().end(command.startsWith('cat ') ? key.private : 'id_ed25519.pub\0')
      })
    })
    t.after(() => hop.close())
    const jump = { host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }
    for (const route of [
      { connectionHoppings: [] },
      { connectionHoppings: [jump] },
      { connectionHoppings: [jump], useSshAgent: true, sshAgent: path.join(tmpDir, 'unavailable-agent.sock') }
    ]) {
      const options = { ...passwordSessionOptions(target.port), hasHopping: true, ...route }
      const previousOffers = offers
      await assert.rejects(session(options, createPromptWs(() => [])), /authentication methods failed|User cancel/i)
      assert.equal(offers, previousOffers, 'an ordinary saved password does not enable discovery')
      const ws = createPromptWs(() => [PASSWORD])
      const first = await session({ ...options, password: '', bookmarkPasswordRequest: 'request' }, ws)
      try {
        const accepted = sentOf(ws, 'session-interactive').find(p => p.id === first.acceptedPasswordPrompt)
        assert.equal(accepted.options.discoverSshKeysWithPassword, true)
        options.discoverSshKeysWithPassword = accepted.options.discoverSshKeysWithPassword
      } finally {
        first.kill()
      }
      accountPassword = PASSWORD + '-rotated'
      const rotated = savedSshAuthFields(options, { password: accountPassword })
      for (eitherOrder of [false, true]) {
        const before = connections
        const keyboardBefore = keyboardAttempts
        const reopened = await session(rotated, createPromptWs(() => assert.fail('saved login should provide both factors')))
        reopened.kill()
        assert.equal(connections, before + 1, 'both factors belong to one login')
        assert.equal(keyboardAttempts, keyboardBefore, 'reuse the signing key before asking for an alternate factor')
      }
      eitherOrder = false
      accountPassword = PASSWORD
    }
  })

  async function checkJumpKeyTransports (password) {
    const wrong = utils.generateKeyPairSync('ed25519')
    const right = utils.generateKeyPairSync('ed25519')
    const authenticate = publicKeyOnlyAuth(right.public)
    let targetLogins = 0
    let hopLogins = 0
    const target = await startServer(ctx => {
      if (ctx.method === 'none') targetLogins++
      authenticate(ctx)
    })
    const hopAuth = passwordOnlyAuth()
    const reads = []
    const loginsBeforeRead = []
    const hop = await startServer(ctx => {
      if (ctx.method === 'none') hopLogins++
      hopAuth(ctx)
    }, target.port, sshSession => {
      sshSession.on('exec', (accept, reject, { command }) => {
        const stream = accept()
        if (command.startsWith('cat ')) {
          loginsBeforeRead.push(targetLogins)
          reads.push(command)
          stream.end(reads.length === 1 ? wrong.private : right.private)
        } else {
          stream.end("old key.pub\0owner's key.pub\0")
        }
      })
    })
    const ws = createPromptWs(() => [])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(target.port),
        password,
        discoverSshKeysWithPassword: !!password,
        hasHopping: true,
        connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
      }, ws)
      assert.equal(hopLogins, 1)
      assert.deepEqual(loginsBeforeRead, [0, 1])
      assert.equal(targetLogins, 2)
      assert.deepEqual(reads, [
        'cat "$HOME"/.ssh/\'old key\'',
        String.raw`cat "$HOME"/.ssh/'owner'"'"'s key'`
      ])
      assert.equal(ws.prompts.length, 0)
    } finally {
      term?.kill()
      await hop.close()
      await target.close()
    }
  }

  test('tries the next jump-host key on a fresh destination transport', () => checkJumpKeyTransports())
  test('a saved password reads each jump-host key before starting its destination handshake', () => checkJumpKeyTransports(PASSWORD))

  test('a rejected jump-host identity keeps its auth error beside a certificate and an orphan', async () => {
    const identity = utils.generateKeyPairSync('ed25519')
    const offered = []
    const target = await startServer(ctx => {
      if (ctx.method === 'publickey') offered.push(ctx.key.data)
      ctx.reject(['publickey'])
    })
    const reads = []
    let sftpRequests = 0
    const readIdentity = 'cat "$HOME"/.ssh/\'id_ed25519\''
    const readOrphan = 'cat "$HOME"/.ssh/\'orphan\''
    const hop = await startServer(passwordOnlyAuth(), target.port, channel => {
      channel.on('exec', (accept, reject, { command }) => {
        const stream = accept()
        if (!command.startsWith('cat ')) {
          stream.end('id_ed25519-cert.pub\0orphan.pub\0id_ed25519.pub\0')
          return
        }
        reads.push(command)
        if (command === readIdentity) {
          stream.end(identity.private)
        } else {
          stream.exit(1)
          stream.end()
        }
      })
      channel.on('sftp', (accept, reject) => { sftpRequests++; reject() })
    })
    try {
      await assert.rejects(session({
        ...passwordSessionOptions(target.port),
        password: undefined,
        hasHopping: true,
        connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
      }, createPromptWs(() => [''])), { message: 'All configured authentication methods failed' })
      assert.deepEqual(offered, [parseKey(identity.public).getPublicSSH()])
      assert.deepEqual(reads, [readOrphan, readIdentity])
      assert.equal(sftpRequests, 0)
    } finally {
      await hop.close()
      await target.close()
    }
  })

  async function checkSftpKeyFallback (handleExec, savedLogin = {}) {
    const key = utils.generateKeyPairSync('ed25519')
    const directory = path.join(tmpDir, '.ssh')
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, "owner's key.pub"), key.public)
    fs.writeFileSync(path.join(directory, "owner's key"), key.private)
    const target = await startServer(publicKeyOnlyAuth(key.public))
    let sftpSessions = 0
    let sftpClosed = false
    const hop = await startServer(passwordOnlyAuth(), target.port, channel => {
      channel.on('exec', (accept, reject, { command }) => handleExec(accept(), command))
      channel.on('sftp', accept => {
        sftpSessions++
        const sftp = accept()
        sftp.once('close', () => { sftpClosed = true })
        attachSftp(sftp, tmpDir)
      })
    })
    const ws = createPromptWs(() => [])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(target.port),
        password: undefined,
        ...savedLogin,
        hasHopping: true,
        connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
      }, ws)
      assert.equal(sftpSessions, 1)
      assert.equal(ws.prompts.length, 0)
      await waitFor(() => sftpClosed)
    } finally {
      term?.kill()
      await hop.close()
      await target.close()
    }
  }

  for (const status of [null, 0]) {
    test(`a jump host with no sh can supply keys over SFTP (exit status ${status})`, () =>
      checkSftpKeyFallback(stream => {
        // PowerShell can report command-not-found on stderr with status 0 or no status.
        stream.stderr.write('sh: command not found')
        if (status !== null) stream.exit(status)
        stream.end()
      }))
  }

  test('a saved login closes jump-host SFTP after discovering its signing key', () =>
    checkSftpKeyFallback(stream => {
      stream.exit(127)
      stream.end()
    }, { password: PASSWORD, discoverSshKeysWithPassword: true }))

  test('SFTP recovers a jump-host key when the shell lists it but cannot read it', () =>
    checkSftpKeyFallback((stream, command) => {
      if (command.startsWith('cat ')) {
        stream.exit(1)
        stream.end()
      } else {
        stream.end("owner's key.pub\0")
      }
    }))

  test('unavailable jump-key discovery still allows passwords and explains a final auth failure', async () => {
    const target = await startServer(passwordOnlyAuth())
    const keyName = 'team\njump key'
    const partialContents = 'private key bytes returned before the read failed'
    let failure = 'listing'
    const hop = await startServer(passwordOnlyAuth(), target.port, channel => {
      channel.on('exec', (accept, reject, { command }) => {
        const stream = accept()
        if (failure === 'listing') {
          stream.exit(127)
          stream.end()
        } else if (!command.startsWith('cat ')) {
          stream.end(keyName + '.pub\0')
        } else if (failure === 'unreadable') {
          stream.exit(1)
          stream.end(partialContents)
        } else {
          stream.exit(0)
          stream.end()
        }
      })
      channel.on('sftp', (accept, reject) => reject())
    })
    const options = {
      ...passwordSessionOptions(target.port),
      password: undefined,
      hasHopping: true,
      connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
    }
    let term
    try {
      term = await session(options, createPromptWs(() => [PASSWORD]))
      const cases = [
        ['listing', 'sh: command exited with status 127'],
        ['unreadable', 'sh: could not read any listed private key: "team\\njump key": command exited with status 1'],
        ['empty', 'sh: could not read any listed private key: "team\\njump key": private key file was empty']
      ]
      for (const [mode, expected] of cases) {
        failure = mode
        await assert.rejects(session(options, createPromptWs(() => ['wrong-password'])), err => {
          assert.match(err.message, /authentication methods failed/i)
          assert.ok(err.message.includes(expected), err.message)
          assert.ok(!err.message.includes(partialContents))
          assert.match(err.message, /SFTP: .*subsystem/i)
          assert.match(err.message, /credentials for the destination/i)
          return true
        })
      }
    } finally {
      term?.kill()
      await hop.close()
      await target.close()
    }
  })

  test('a failed destination login closes the established jump host transport', async () => {
    const target = await startServer(passwordOnlyAuth())
    const hop = await startServer(passwordOnlyAuth(), target.port)
    try {
      await assert.rejects(session({
        ...passwordSessionOptions(target.port),
        password: 'wrong-target-password',
        hasHopping: true,
        connectionHoppings: [{ host: '127.0.0.1', port: hop.port, username: USERNAME, password: PASSWORD }]
      }, createPromptWs(() => [''])), /authentication methods failed/i)
      await waitFor(() => hop.clients.size === 0 && target.clients.size === 0)
    } finally {
      await hop.close()
      await target.close()
    }
  })

  test('a refused shell releases the authenticated transport', async () => {
    const server = await startServer(passwordOnlyAuth(), undefined, sshSession => {
      sshSession.on('pty', accept => accept())
      sshSession.on('shell', (accept, reject) => reject())
    })
    try {
      await assert.rejects(session({
        ...passwordSessionOptions(server.port),
        enableSsh: true
      }, createPromptWs(() => [])), /shell/i)
      await waitFor(() => server.clients.size === 0)
    } finally {
      await server.close()
    }
  })

  test('registering a listener without a shell warns once and still allows cleanup', async t => {
    const server = await startServer(passwordOnlyAuth())
    let term
    try {
      term = await session(passwordSessionOptions(server.port), createPromptWs(() => []))
      const warn = t.mock.method(log, 'warn', () => {})
      const listener = () => {}
      term.on('data', listener)
      term.off('data', listener)
      assert.equal(warn.mock.callCount(), 1)
      assert.deepEqual(warn.mock.calls[0].arguments.slice(1), [term.pid, 'data'])
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('the opened shell receives terminal settings, resizes and encoded input', async () => {
    let pty
    let resized
    let stream
    const env = {}
    const server = await startServer(passwordOnlyAuth(), undefined, sshSession => {
      sshSession.on('env', (accept, reject, { key, val }) => {
        env[key] = val
        accept?.()
      })
      sshSession.on('pty', (accept, reject, info) => {
        pty = info
        accept()
      })
      sshSession.on('window-change', (accept, reject, info) => { resized = info })
      sshSession.on('shell', accept => { stream = accept() })
    })
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port),
        enableSsh: true,
        term: 'xterm-color',
        rows: 31,
        cols: 97,
        envLang: 'fr_FR.UTF-8',
        setEnv: 'EDITOR=vi GREP_OPTIONS=--color=always',
        encode: 'latin1'
      }, createPromptWs(() => []))
      assert.deepEqual([pty.term, pty.rows, pty.cols], ['xterm-color', 31, 97])
      assert.deepEqual(env, {
        LANG: 'fr_FR.UTF-8',
        EDITOR: 'vi',
        GREP_OPTIONS: '--color=always'
      })

      const input = once(stream, 'data', { signal: AbortSignal.timeout(3000) })
      term.resize(112, 42)
      term.write('café')
      assert.deepEqual((await input)[0], Buffer.from('café', 'latin1'))
      assert.deepEqual([resized?.rows, resized?.cols], [42, 112])
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a cleared bookmark locale inherits the server locale on SSH requests', async () => {
    const requests = []
    const server = await startServer(passwordOnlyAuth(), undefined, sshSession => {
      const env = {}
      sshSession.on('env', (accept, reject, { key, val }) => { env[key] = val })
      sshSession.on('pty', accept => accept())
      sshSession.on('shell', accept => {
        requests.push(env)
        accept()
      })
      sshSession.on('exec', accept => {
        requests.push(env)
        const channel = accept()
        channel.exit(0)
        channel.end()
      })
    })
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port),
        enableSsh: true,
        envLang: '',
        setEnv: 'EDITOR=vi'
      }, createPromptWs(() => []))
      await term.execCommand('true')
      assert.deepEqual(requests, [{ EDITOR: 'vi' }, { EDITOR: 'vi' }])
      assert.deepEqual(term.getEnv({}), { LANG: 'en_US.UTF-8' })
      assert.deepEqual(term.getEnv({ envLang: '', setEnv: 'LANG=C.UTF-8' }), { LANG: 'C.UTF-8' })
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('handles password and otp in the same keyboard-interactive round', async () => {
    const server = await startServer(sameRoundKeyboardInteractiveAuth())
    const ws = createPromptWs((options) => {
      assert.equal(options.prompts.length, 2)
      return [PASSWORD, OTP]
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSWORD,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(ws.prompts.length, 1)
      assert.match(ws.prompts[0].prompts[1].prompt, /verification code/i)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('handles otp then password across separate keyboard-interactive rounds', async () => {
    const rounds = []
    const server = await startServer(splitRoundKeyboardInteractiveAuth(rounds))
    const ws = createPromptWs((options, prompts) => {
      if (prompts.length === 1) {
        assert.match(options.prompts[0].prompt, /verification code/i)
        return [OTP]
      }
      assert.match(options.prompts[0].prompt, /password/i)
      return [PASSWORD]
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSWORD,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      // The code round used to be answered by dropping this connection and
      // redoing the whole keyboard-interactive exchange on a second one (hence
      // the old `['otp', 'otp', 'password']`): the server issued the otp
      // challenge, electerm hung up on it, reconnected without the password and
      // asked for the otp again. Now the round that only asks for the code is
      // answered where it was issued, so the sequence is one exchange per factor
      // and the otp prompt is shown exactly once.
      assert.deepEqual(rounds, ['otp', 'password'])
      assert.equal(ws.prompts.length, 1)
      assert.match(ws.prompts[0].prompts[0].prompt, /verification code/i)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('a label-less otp prompt (question in instructions) is not answered with the saved password', async () => {
    const rounds = []
    const server = await startServer(emptyLabelOtpAuth(rounds))
    const ws = createPromptWs(() => [OTP])

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSWORD,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.ok(term, 'session should be created')
      assert.equal(ws.prompts.length, 1,
        'the otp dialog must be shown, not silently answered with the saved password')
      assert.match(ws.prompts[0].prompts[0].prompt, /mfa code/i,
        'the empty label is filled from the keyboard-interactive instructions')
      assert.deepEqual(rounds, ['password', 'otp'],
        'password first, then the code on the same connection')
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('a spent one-time code is re-asked, not replayed (#4670)', async () => {
    // the connection test already authenticated, so the saved passcode is dead
    const state = { used: new Set([PASSCODE]), rejected: [], rounds: 0 }
    const server = await startServer(oneTimePasscodeAuth(state))
    const ws = createPromptWs((options) => {
      assert.match(options.prompts[0].prompt, /password/i,
        'the dialog must be the password prompt from the retry chain')
      return [`${PASSWORD} 654321`]
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSCODE,
        bookmarkPasswordRequest: 'request',
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.ok(term, 'session should be created with the fresh code')
      // before the fix this was 0: the spent string was auto-filled into every
      // prompt, so the login dead-ended in "All configured authentication
      // methods failed" with nothing for the user to do
      assert.equal(ws.prompts.length, 1, 'exactly one prompt for the fresh code')
      assert.equal(ws.prompts[0].bookmarkPasswordRequest, undefined)
      assert.equal(term.acceptedPasswordPrompt, undefined)
      assert.deepEqual(state.rejected, [PASSCODE],
        'the first attempt replayed the spent code and was rejected')
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('a keyboard-interactive-only server is not reconnected just to drop the password', async () => {
    const state = { used: new Set(), rejected: [], rounds: 0 }
    const server = await startServer(oneTimePasscodeAuth(state))
    const ws = createPromptWs(() => [PASSCODE])

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSCODE,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.ok(term, 'session should be created')
      // the 2FA retry hangs up and reconnects without the password method so
      // keyboard-interactive can answer both factors. When the server never
      // offered `password` at all that reconnect re-runs the identical exchange:
      // a whole extra login per connect, on servers that count them.
      assert.equal(state.rounds, 1, 'one keyboard-interactive exchange')
      assert.deepEqual(state.rejected, [], 'the code was accepted first time')
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('takes back an MFA prompt when the connection dies under it', async () => {
    const server = await startServer(emptyLabelOtpAuth())
    // the dialog stays up and the user walks away: nothing ever answers it
    const ws = createUnansweredPromptWs()

    const attempt = session({
      host: '127.0.0.1',
      port: server.port,
      username: USERNAME,
      password: PASSWORD,
      useSshAgent: false,
      enableSsh: false,
      tabId: 'tab-mfa',
      readyTimeout: 5000
    }, ws).catch(e => e)

    // wait until the prompt is on screen, then drop the connection the way a
    // network loss during a 2FA login does
    for (let i = 0; i < 200 && !sentOf(ws, 'session-interactive').length; i++) {
      await delay(10)
    }
    await server.close()
    const err = await attempt

    assert.ok(err instanceof Error, 'an unanswered prompt must end the attempt')
    const prompts = sentOf(ws, 'session-interactive')
    const closes = sentOf(ws, 'session-interactive-close')
    assert.equal(prompts.length, 1, 'one attempt, one prompt - no retry loop')
    assert.equal(closes.length, 1, 'the dead prompt is taken back')
    assert.equal(closes[0].id, prompts[0].id, 'the close names the prompt it ends')
    assert.equal(closes[0].tabId, 'tab-mfa',
      'the close names the tab, so the renderer can stop reconnecting it')
  })

  test('a cancelled MFA prompt ends the attempt instead of asking again', async () => {
    const server = await startServer(emptyLabelOtpAuth())
    const ws = createPromptWs(() => [])

    let err
    try {
      await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSWORD,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)
    } catch (e) {
      err = e
    } finally {
      await server.close()
    }

    assert.ok(err, 'cancelling the prompt must fail the connection')
    assert.match(err.message, /User cancel/)
    assert.equal(ws.prompts.length, 1,
      'a cancelled prompt must not be asked a second time')
  })

  for (const partialSuccess of [false, true]) {
    test(`a prompted password followed by OTP is saveable only if accepted (partial success: ${partialSuccess})`, async () => {
      const server = await startServer(ctx => {
        if (ctx.method === 'password') return ctx.reject(['keyboard-interactive'], partialSuccess)
        if (ctx.method === 'keyboard-interactive') {
          return ctx.prompt([{ prompt: 'OTP:', echo: false }], ([code]) => {
            if (code === OTP) ctx.accept()
            else ctx.reject()
          })
        }
        ctx.reject(['password'])
      })
      const ws = createPromptWs(options => [options.prompts[0].prompt === 'password' ? PASSWORD : OTP])
      let term
      try {
        term = await session({
          ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
        }, ws)
        const prompts = sentOf(ws, 'session-interactive')
        const password = prompts.find(p => p.options.bookmarkPasswordRequest === 'request')
        assert.equal(password?.options.prompts[0].prompt, 'password')
        const otp = prompts.find(p => p.options.prompts?.[0]?.prompt === 'OTP:')
        assert.ok(otp)
        assert.equal(otp.options.bookmarkPasswordRequest, undefined)
        assert.equal(term.acceptedPasswordPrompt, partialSuccess ? password.id : undefined)
      } finally {
        term?.kill()
        await server.close()
      }
    })
  }

  for (const partialSuccess of [false, true]) {
    test(`keyboard password followed by public key only counts with partial success (${partialSuccess})`, async () => {
      const key = utils.generateKeyPairSync('ed25519')
      const acceptKey = publicKeyOnlyAuth(key.public)
      const server = await startServer(ctx => {
        if (ctx.method === 'none') return ctx.reject(['keyboard-interactive'])
        if (ctx.method === 'keyboard-interactive') {
          return ctx.prompt([{ prompt: 'Password:', echo: false }], () => ctx.reject(['publickey'], partialSuccess))
        }
        return acceptKey(ctx)
      })
      const ws = createPromptWs(() => [PASSWORD])
      let term
      try {
        term = await session({
          ...passwordSessionOptions(server.port), password: '', privateKey: key.private, bookmarkPasswordRequest: 'request'
        }, ws)
        const prompt = sentOf(ws, 'session-interactive').find(p => p.options.bookmarkPasswordRequest)
        assert.ok(prompt)
        assert.equal(term.acceptedPasswordPrompt, partialSuccess ? prompt.id : undefined)
      } finally {
        term?.kill()
        await server.close()
      }
    })
  }

  test('a rejected keyboard retry does not count when a key authenticates instead', async () => {
    const key = utils.generateKeyPairSync('ed25519')
    const acceptKey = publicKeyOnlyAuth(key.public)
    const server = await startServer(ctx => {
      if (ctx.method === 'none') return ctx.reject(['keyboard-interactive'])
      if (ctx.method === 'keyboard-interactive') {
        return ctx.prompt([{ prompt: 'Password:', echo: false }], ([value]) => {
          ctx.reject(value === 'old' ? ['keyboard-interactive'] : ['publickey'])
        })
      }
      return acceptKey(ctx)
    })
    const ws = createPromptWs(() => [PASSWORD])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), password: 'old', privateKey: key.private, bookmarkPasswordRequest: 'request'
      }, ws)
      assert.equal(ws.prompts.length, 1)
      assert.equal(ws.prompts[0].bookmarkPasswordRequest, 'request')
      assert.equal(term.acceptedPasswordPrompt, undefined)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a keyboard-interactive password prompt offers to save the bookmark password', async () => {
    const server = await startServer(emptyLabelPasswordAuth())
    const ws = createPromptWs(() => [PASSWORD])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
      }, ws)
      const prompts = sentOf(ws, 'session-interactive').filter(p => p.options.mode !== 'confirm')
      assert.equal(prompts.length, 1)
      assert.equal(prompts[0].options.bookmarkPasswordRequest, 'request')
      assert.equal(prompts[0].options.bookmarkUsername, USERNAME)
      assert.equal(term.acceptedPasswordPrompt, prompts[0].id)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a saved password answered through keyboard-interactive is not offered for saving', async () => {
    const server = await startServer(emptyLabelPasswordAuth())
    const ws = createPromptWs(() => assert.fail('saved login should not prompt'))
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), bookmarkPasswordRequest: 'request'
      }, ws)
      assert.equal(ws.prompts.length, 0)
      assert.equal(term.acceptedPasswordPrompt, undefined)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a keyboard-interactive prompt that also asks for a code is not offered for saving', async () => {
    const server = await startServer(sameRoundKeyboardInteractiveAuth())
    const ws = createPromptWs(() => [PASSWORD, OTP])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
      }, ws)
      assert.equal(ws.prompts.length, 1)
      assert.equal(ws.prompts[0].bookmarkPasswordRequest, undefined)
      assert.equal(ws.prompts[0].bookmarkUsername, undefined)
      assert.equal(term.acceptedPasswordPrompt, undefined)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  for (const [name, instructions, keyword2FA] of [
    ['Login', 'Append your OTP'],
    ['Access', 'Append the 6-digit code to your password.'],
    ['Next code', 'Enter your password and the next OTP together.'],
    ['Next instruction', 'Next, enter your password followed immediately by your OTP.'],
    ['Single string', 'You will be asked to enter your password and OTP as a single string.'],
    ['No spaces', 'You will be prompted for your password followed immediately by your OTP without spaces.'],
    ['No separator', 'Do not include a space between your password and OTP.'],
    ['No space', 'Enter your password, then enter your OTP without a space.'],
    ['Single field', 'Your password and OTP must be entered in one field. Click Next.'],
    ['Same field', 'Enter your password, then enter your OTP in the same field.'],
    ['One field', 'Enter your password, then type the verification code (all in one field).'],
    ['Compact', 'Enter your password, then enter your OTP (no spaces).'],
    ['Single submission', 'Enter your password, then enter your OTP before pressing Enter.'],
    ['No separate code', 'Enter your password followed by the OTP, do not enter the OTP separately.'],
    ['Combined', 'Enter password and 6-digit code.'],
    ['One entry', 'Enter your password followed by OTP (do not enter separately).'],
    ['One answer', 'Enter your password followed by the OTP. Do not enter the OTP separately.'],
    ['Custom keywords', 'Append your OTP', ['access token']],
    ['Custom challenge', 'Append the access token', 'access token'],
    ['Password + verification code', ''],
    ['Password + code', '']
  ]) {
    test(`a combined password in the keyboard prompt hints is not saved (${name})`, async () => {
      const server = await startServer(ctx => {
        if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
        ctx.prompt([{ prompt: 'Password:', echo: false }], name, instructions, ([value]) => {
          if (value === PASSCODE) ctx.accept()
          else ctx.reject(['keyboard-interactive'])
        })
      })
      const ws = createPromptWs(() => [PASSCODE])
      let term
      try {
        term = await session({
          ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request', keyword2FA
        }, ws)
        assert.equal(ws.prompts.length, 1)
        assert.equal(ws.prompts[0].bookmarkPasswordRequest, undefined)
        assert.equal(term.acceptedPasswordPrompt, undefined)
      } finally {
        term?.kill()
        await server.close()
      }
    })
  }

  test('an account retry cannot save an answer auto-filled into a combined challenge', async () => {
    const combined = oneTimePasscodeAuth({ used: new Set(), rejected: [], rounds: 0 })
    let first = true
    const server = await startServer(ctx => {
      if (first) {
        first = false
        return ctx.reject(['password'])
      }
      return combined(ctx)
    })
    const ws = createPromptWs(() => [PASSCODE])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
      }, ws)
      assert.equal(ws.prompts.length, 1)
      assert.equal(ws.prompts[0].bookmarkPasswordRequest, 'request')
      assert.equal(term.acceptedPasswordPrompt, undefined)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  for (const [label, instructions] of [['Password:', 'Append your OTP'], ['Response:', 'Password + OTP'], ['Passcode:', 'Password + OTP']]) {
    test(`a combined challenge (${label}) stays unsaveable when a retry omits the instructions`, async () => {
      const server = await startServer(ctx => {
        if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
        ctx.prompt([{ prompt: label, echo: false }], 'Login', instructions, () => {
          ctx.prompt([{ prompt: 'Password:', echo: false }], 'Retry', '', ([value]) => {
            if (value === PASSCODE) ctx.accept()
            else ctx.reject(['keyboard-interactive'])
          })
        })
      })
      const ws = createPromptWs((options, prompts) => [prompts.length === 1 ? 'spent' : PASSCODE])
      let term
      try {
        term = await session({
          ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
        }, ws)
        assert.equal(ws.prompts.length, 2)
        for (const prompt of ws.prompts) assert.equal(prompt.bookmarkPasswordRequest, undefined)
        assert.equal(term.acceptedPasswordPrompt, undefined)
      } finally {
        term?.kill()
        await server.close()
      }
    })
  }

  for (const {
    codeLabel, codeHint = '', codeTitle = '', instructions = '', name = 'Two-Factor Authentication', label = 'Password:'
  } of [
      { codeLabel: 'Verification code:', instructions: 'Enter your password. A verification code will be requested next.', name: 'MFA required' },
      { codeLabel: 'Enter verification code:', instructions: 'Enter your password. A verification code will be requested next.', name: 'MFA Login' },
      { codeLabel: 'Duo code:', instructions: 'Enter your password. A verification code will be requested next.', name: 'Duo Two-Factor Authentication' },
      { codeLabel: 'Your OTP:', instructions: 'Enter your password. A verification code will be requested next.', name: 'Two-Factor Authentication for ops' },
      { codeLabel: 'Security code:', instructions: 'Enter your password. A verification code will be requested next.', name: 'Login', label: '' },
      { codeLabel: 'One-time password:' },
      { codeLabel: 'One time password:' },
      { codeLabel: 'Passcode:', instructions: 'Enter your password, followed by your OTP at the next prompt.' },
      { codeLabel: 'OTP:', instructions: 'You will be prompted for your OTP separately.' },
      { codeLabel: 'TOTP:', instructions: 'Enter your password. You will then be asked for your OTP.' },
      { codeLabel: 'OTP only:', instructions: 'Enter your password only. Do not append your OTP.' },
      { codeLabel: 'Enter OTP:', instructions: 'Enter your password. Next, enter your OTP.' },
      { codeLabel: 'Enter the OTP:', instructions: 'Enter your password now. OTP will follow.' },
      { codeLabel: 'SMS code:', instructions: 'Enter your password. An OTP will be sent to your phone.' },
      { codeLabel: 'OTP:', codeTitle: 'Password authentication', codeHint: 'Enter your OTP' },
      { codeLabel: 'Verification code:', codeHint: 'Enter the code sent to +1 555 555 1234.' },
      { codeLabel: 'Verification code:', codeHint: 'Enter your verification code without spaces.' },
      { codeLabel: 'OTP:', codeTitle: 'Login', codeHint: 'Password accepted. Enter your OTP.' },
      { codeLabel: '', codeTitle: 'Login', codeHint: 'Password accepted. Next, enter your OTP.' },
      { codeLabel: '', codeTitle: 'Login', codeHint: 'Enter your 6-digit code:' }
    ]) {
    const codeQuestion = codeLabel || codeHint
    test(`only the password is saveable before ${codeHint || codeLabel}`, async () => {
      const server = await startServer(ctx => {
        if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive'])
        if (ctx.username !== USERNAME) return ctx.reject(['keyboard-interactive'])
        ctx.prompt([{ prompt: label, echo: false }], name, instructions, ([password]) => {
          if (password !== PASSWORD) return ctx.reject(['keyboard-interactive'])
          ctx.prompt([{ prompt: codeLabel, echo: false }], codeTitle, codeHint, ([code]) => {
            if (code === OTP) ctx.accept()
            else ctx.reject(['keyboard-interactive'])
          })
        })
      })
      const ws = createPromptWs(options => {
        return options.prompts[0].prompt === codeQuestion ? [OTP] : [PASSWORD]
      })
      let term
      try {
        term = await session({
          ...passwordSessionOptions(server.port), password: '', bookmarkPasswordRequest: 'request'
        }, ws)
        const prompts = sentOf(ws, 'session-interactive').filter(p => p.options.mode !== 'confirm')
        assert.equal(prompts.length, 2)
        const [password, code] = prompts
        assert.equal(password.options.bookmarkPasswordRequest, 'request')
        assert.equal(password.options.bookmarkUsername, USERNAME)
        assert.equal(code.options.bookmarkPasswordRequest, undefined)
        assert.equal(term.acceptedPasswordPrompt, password.id)

        term.kill()
        term = undefined
        const reconnect = createPromptWs(() => [OTP])
        term = await session({ ...passwordSessionOptions(server.port), bookmarkPasswordRequest: 'request' }, reconnect)
        assert.deepEqual(reconnect.prompts.map(p => p.prompts[0].prompt), [codeQuestion])
        assert.equal(reconnect.prompts[0].bookmarkPasswordRequest, undefined)
        assert.equal(term.acceptedPasswordPrompt, undefined)
      } finally {
        term?.kill()
        await server.close()
      }
    })
  }

  test('a replacement password prompted after a rejected saved password is accepted through keyboard-interactive', async () => {
    const server = await startServer(emptyLabelPasswordAuth())
    const ws = createPromptWs(() => [PASSWORD])
    let term
    try {
      term = await session({
        ...passwordSessionOptions(server.port), password: 'wrong', bookmarkPasswordRequest: 'request'
      }, ws)
      const prompts = sentOf(ws, 'session-interactive').filter(p => p.options.mode !== 'confirm')
      assert.equal(prompts.length, 1)
      assert.match(prompts[0].options.name, /password for/)
      assert.equal(prompts[0].options.bookmarkPasswordRequest, 'request')
      assert.equal(term.acceptedPasswordPrompt, prompts[0].id)
    } finally {
      term?.kill()
      await server.close()
    }
  })

  test('a password prompt survives the close of the attempt that asked for it', async () => {
    // #4646: the first attempt has no password and is rejected, which puts the
    // password prompt up; the socket of that rejected attempt then closes, and
    // taking the prompt back with it killed every login with "User cancel".
    const server = await startServer(passwordOnlyAuth())
    const ws = createPromptWs(() => [PASSWORD], { answerDelay: 150 })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        useSshAgent: false,
        enableSsh: false,
        tabId: 'tab-password',
        readyTimeout: 5000
      }, ws)
    } finally {
      term && term.kill()
      await server.close()
    }

    assert.equal(ws.prompts.length, 1, 'asked once, answered once')
    assert.equal(sentOf(ws, 'session-interactive-close').length, 0,
      'the prompt must not be taken back while the user is typing')
  })

  test('a label-less password prompt is still answered with the saved password', async () => {
    const server = await startServer(emptyLabelPasswordAuth())
    const ws = createPromptWs(() => {
      throw new Error('a saved password should answer this prompt automatically')
    })

    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        password: PASSWORD,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.ok(term, 'session should be created')
      assert.equal(ws.prompts.length, 0)
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('connects with ssh agent only and leaves user keys untouched', async (t) => {
    let agent
    try {
      agent = startAgent()
    } catch (error) {
      if (error.code === 'ENOENT') {
        t.skip('ssh-agent is not available in this environment')
      }
      throw error
    }

    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'agent-ed25519',
      type: 'ed25519',
      passphrase: ''
    })

    try {
      runCommand('ssh-add', [keyPair.keyPath], { env: agent.env })
      setEnvVar('SSH_AUTH_SOCK', agent.env.SSH_AUTH_SOCK)
      setEnvVar('SSH_AGENT_PID', agent.env.SSH_AGENT_PID)

      const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
      let term
      try {
        term = await session({
          host: '127.0.0.1',
          port: server.port,
          username: USERNAME,
          sshAgent: agent.env.SSH_AUTH_SOCK,
          useSshAgent: true,
          enableSsh: false,
          readyTimeout: 5000
        }, createPromptWs(() => {
          throw new Error('ssh-agent login should not prompt')
        }))
      } finally {
        term && term.kill()
        await server.close()
      }
    } finally {
      if (agent) {
        agent.kill()
      }
    }
  })

  test('prompts for an unknown host key once and records it in known_hosts', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'host-verify-ed25519',
      type: 'ed25519',
      passphrase: ''
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const knownHostsPath = path.join(process.env.HOME, '.ssh', 'known_hosts')

    let term
    let firstPromptCount = 0
    try {
      const ws = createPromptWs((options, prompts) => {
        firstPromptCount = prompts.length
        assert.equal(options.mode, 'confirm')
        assert.match(options.name, /trust ssh host key/i)
        assert.match(options.instructions.join('\n'), /Fingerprint: SHA256:/)
        return ['trust']
      }, {
        includeConfirmPrompts: true
      })

      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws)

      assert.equal(firstPromptCount, 1)
      assert.match(fs.readFileSync(knownHostsPath, 'utf8'), /^\[127\.0\.0\.1\]:\d+ ssh-ed25519 /)
      term.kill()
      term = null

      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, createPromptWs(() => {
        throw new Error('known_hosts match should not prompt again')
      }))
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  test('waits for host trust confirmation before resolving the session', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'host-verify-blocking-ed25519',
      type: 'ed25519',
      passphrase: ''
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))

    let term
    let pendingHandler
    let sessionResolved = false
    let promptSeenResolve
    const promptSeen = new Promise(resolve => {
      promptSeenResolve = resolve
    })
    const ws = {
      prompts: [],
      s (payload) {
        if (payload && payload.action === 'session-interactive') {
          this.prompts.push(payload.options)
          promptSeenResolve(payload.options)
        }
      },
      once (handler) {
        pendingHandler = handler
      },
      close () {}
    }

    try {
      const sessionPromise = session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000
      }, ws).then(result => {
        sessionResolved = true
        return result
      })

      const promptOptions = await promptSeen
      assert.equal(promptOptions.mode, 'confirm')
      await delay(50)
      assert.equal(sessionResolved, false)
      assert.equal(typeof pendingHandler, 'function')

      pendingHandler({
        results: ['trust']
      })
      term = await sessionPromise
    } finally {
      term && term.kill()
      await server.close()
    }
  })

  /**
   * The `debug` setting is only useful if it reaches the log: ssh2 writes its
   * protocol trace through log.log (level `info`), which a packaged build's
   * `warn` level drops, so session-ssh.js has to move the level as well as pass
   * the flag. ELECTERM_DEBUG is the process-visible half of that (the level
   * itself is pinned in log-debug-level.spec.js, where the packaged policy can
   * be exercised without NODE_ENV=production).
   */
  test('a debug session opens the log level for the ssh2 trace', async () => {
    const keyPair = generateClientKey({
      dir: tmpDir,
      name: 'debug-flag-ed25519',
      type: 'ed25519',
      passphrase: ''
    })
    const server = await startServer(publicKeyOnlyAuth(keyPair.publicKey))
    const ws = createPromptWs(() => {
      throw new Error('no prompt expected')
    })
    // keep the protocol trace out of the developer's real log file
    const originalResolvePath = log.transports.file.resolvePath
    const traceDir = makeTmpDir()
    log.transports.file.resolvePath = () => path.join(traceDir, 'main.log')
    const previous = process.env.ELECTERM_DEBUG
    let term
    try {
      term = await session({
        host: '127.0.0.1',
        port: server.port,
        username: USERNAME,
        privateKey: keyPair.privateKey,
        useSshAgent: false,
        enableSsh: false,
        readyTimeout: 5000,
        debug: true
      }, ws)

      assert.equal(process.env.ELECTERM_DEBUG, '1')
      const trace = fs.readFileSync(path.join(traceDir, 'main.log'), 'utf8')
      assert.match(trace, /Local ident/)
      assert.match(trace, /Remote ident/)
    } finally {
      term && term.kill()
      log.transports.file.resolvePath = originalResolvePath
      fs.rmSync(traceDir, { recursive: true, force: true })
      setEnvVar('ELECTERM_DEBUG', previous)
      await server.close()
    }
  })
})
