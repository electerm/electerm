const fs = require('fs')
const path = require('path')
const defaultIdentities = require('../../common/ssh-default-identities')
const log = require('../../common/log')
const { bookmarkAlgorithms, canRetryWithAltAlgorithms } = require('../ssh2-alg')
const { Client } = require('@electerm/ssh2')
const proxySock = require('../socks')
const { maybeProxyCommand } = require('../ssh-proxy-command')
const { buildConnectOptions, expandKeyPath, isIdentityPublicKey, resolveKeyFiles } = require('./options')
const { credentialPrompt } = require('./prompts')
const { handshake } = require('./handshake')

function proxyMessage (session, text) {
  log.log('ssh proxy command:', text.trim())
  const url = text.match(/https?:\/\/\S+/)
  if (url && session.ws && !session.proxyCommandUrlShown) {
    session.proxyCommandUrlShown = true
    session.ws.s({
      action: 'ssh-proxy-command-message',
      message: text.trim(),
      url: url[0],
      tabId: session.initOptions.srcTabId
    })
  }
}

async function openTransport (session, options, { target, upstream }) {
  if (upstream) {
    return new Promise((resolve, reject) => {
      upstream.forwardOut('127.0.0.1', 0, target.host, target.port, (err, socket) => {
        if (err) reject(err)
        else resolve({ socket })
      })
    })
  }
  const { initOptions } = session
  if (initOptions.proxy) {
    return proxySock({ ...target, proxy: initOptions.proxy, readyTimeout: initOptions.readyTimeout })
  }
  if (!initOptions.connectionHoppings?.length) {
    return maybeProxyCommand(initOptions, options, { onMessage: text => proxyMessage(session, text) })
  }
}

async function connectAttempt (session, options, settings) {
  const transport = await openTransport(session, options, settings)
  const conn = new Client()
  session.nextConn = conn
  try {
    const config = { ...options }
    if (transport?.socket) {
      delete config.host
      delete config.port
      config.sock = transport.socket
    }
    await handshake(session, conn, config, settings.target, {
      ...settings,
      // The proxy command serves its own SSH endpoint. An ordinary proxy or
      // forwarded socket still verifies the original host and port.
      skipHostVerification: !!transport?.dispose
    })
    if (transport?.dispose) session.proxyCommandDispose = transport.dispose
    return conn
  } catch (err) {
    conn.end()
    // Key parsing can fail before ssh2 takes ownership of the socket.
    transport?.socket?.destroy()
    transport?.dispose?.()
    throw err
  } finally {
    session.nextConn = null
  }
}

async function connectWithCredentials (session, credentials, {
  target, upstream, keyName, forwardX11, passwordState = {}, keyboardOnly = false
}) {
  const options = { ...credentials }
  const settings = { target, upstream, forwardX11, passwordState, savedPassword: options.password, allowMfaRetry: !keyboardOnly }
  if (keyboardOnly) delete options.password
  if (!upstream) {
    if (session.altAlg) options.algorithms = bookmarkAlgorithms(session.initOptions, true)
    session.connectOptions = options
  }
  let askedPassphrase = false
  while (true) {
    try {
      return await connectAttempt(session, options, settings)
    } catch (err) {
      if (session.prompts.aborted || typeof err?.message !== 'string') throw err
      if (!upstream && !session.altAlg && canRetryWithAltAlgorithms(err, session.initOptions)) {
        session.altAlg = true
        options.algorithms = bookmarkAlgorithms(session.initOptions, true)
      } else if (settings.allowMfaRetry && err.message === '2FA_RETRY') {
        settings.allowMfaRetry = false
        delete options.password
      } else if (!askedPassphrase && err.message.includes('passphrase')) {
        askedPassphrase = true
        const prompt = credentialPrompt(`passphrase for ${keyName || 'privateKey'}`, 'passphrase')
        const [answer] = await session.prompts.ask(prompt, null, upstream)
        if (!answer) throw err
        options.passphrase = answer
      } else {
        throw err
      }
    }
  }
}

function * configuredCredentials (options, files = options.identityFiles) {
  if (!files && options.certificate && options.privateKeyPath && options.agent) files = [options.privateKeyPath]
  if (files && !options.privateKey) {
    const base = { ...options }
    delete base.privateKeyPath
    if (base.agent) {
      yield { options: { ...base, deferKeyboard: true }, allowAgentFallback: true }
    }
    for (const file of new Set([options.privateKeyPath, ...files])) {
      if (!file || file === 'none' || file.endsWith('.pub') || !fs.existsSync(expandKeyPath(file))) continue
      // The agent already had its own attempt. Keep its forwarding socket
      // without retrying agent authentication after each rejected file.
      let candidate
      try {
        // A rejected agent identity has the same public key on disk. Avoid
        // unlocking it again before moving on to another available signer.
        if (base.agent?.alreadyOfferedFile?.(file)) continue
        candidate = resolveKeyFiles({ ...base, privateKeyPath: file, skipAgentAuth: true, deferKeyboard: true })
      } catch (err) {
        log.warn('could not read configured SSH key', file, err.message)
        continue
      }
      yield { options: candidate, keyName: file, allowInvalidKey: true }
    }
    if (base.remainingAgent) {
      yield { options: { ...base, agent: base.remainingAgent, deferKeyboard: true }, allowAgentFallback: true }
    }
    yield { options: { ...base, skipAgentAuth: true } }
    return
  }
  yield { options: resolveKeyFiles(options), keyName: options.privateKeyPath }
}

function * localCredentials (options) {
  const dir = process.env.sshKeysPath
  if (dir && !options.identityFiles && !options.privateKeyPath && !options.privateKey && !options.password && options.authType !== 'agent') {
    if (options.agent) {
      // Conventional identity files still work when a desktop agent is empty.
      // Never enumerate unrelated user-named keys after an agent attempt.
      yield * configuredCredentials(options, defaultIdentities.map(name => path.join(dir, name)))
      return
    }
    let files = []
    try {
      files = fs.readdirSync(dir)
    } catch (err) {
      log.warn('could not list local SSH keys', err.message)
    }
    for (const file of files.filter(isIdentityPublicKey)) {
      const keyName = path.join(dir, file.slice(0, -4))
      try {
        const privateKey = fs.readFileSync(keyName, 'utf8')
        yield { options: { ...options, privateKey }, keyName }
      } catch (err) {
        log.warn('could not read local SSH key', keyName, err.message)
      }
    }
  }
  yield * configuredCredentials(options)
}

async function connectEndpoint (session, base, candidates, settings) {
  const { target, upstream } = settings
  const passwordState = {}
  let lastError
  for await (const { options, keyName, allowAgentFallback, allowInvalidKey } of candidates) {
    try {
      return await connectWithCredentials(session, options, { ...settings, keyName, passwordState })
    } catch (err) {
      if (session.prompts.aborted || typeof err?.message !== 'string') throw err
      const invalidKey = err.message.startsWith('Cannot parse privateKey:') ||
        err.message === 'privateKey value does not contain a (valid) private key'
      if (allowAgentFallback && err.level === 'agent') {
        // The agent may have disconnected before offering every listed key.
        options.agent.available?.clear()
        lastError = err
        continue
      }
      if (allowInvalidKey && invalidKey) {
        lastError = err
        continue
      }
      if (options !== base && err.message.includes('passphrase')) continue
      if (!err.message.includes('All configured authentication methods failed')) throw err
      lastError = err
    }
  }

  // A jump host with explicit credentials reports its authentication error.
  if (base.authType === 'agent' || (upstream && (base.password || base.privateKey))) throw lastError
  // Ask once after exhausting the available credentials. A rejected saved
  // password can contain a spent OTP, so only a fresh answer can be retried.
  const prompt = credentialPrompt(`password for ${base.username}@${target.host}`, 'password')
  const [password] = await session.prompts.ask(prompt, null, upstream)
  if (!password) throw lastError
  return connectWithCredentials(session, { ...base, password }, { ...settings, keyName: base.privateKeyPath })
}

async function connectFirst (session) {
  const { initOptions } = session
  const base = buildConnectOptions(initOptions)
  if (!base.username) {
    const [username] = await session.prompts.ask(credentialPrompt('username', 'username', true))
    if (!username) throw new Error('An SSH username is required')
    base.username = username
  }
  return connectEndpoint(session, base, localCredentials(base), {
    target: { host: base.host, port: base.port || 22 },
    forwardX11: !initOptions.connectionHoppings?.length,
    keyboardOnly: !!initOptions.isMFA
  })
}

module.exports = { connectFirst, connectEndpoint, configuredCredentials }
