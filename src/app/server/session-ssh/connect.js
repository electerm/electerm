const fs = require('fs')
const path = require('path')
const defaultIdentities = require('../../common/ssh-default-identities')
const log = require('../../common/log')
const { bookmarkAlgorithms, canRetryWithAltAlgorithms } = require('../ssh2-alg')
const { Client } = require('@electerm/ssh2')
const proxySock = require('../socks')
const { maybeProxyCommand } = require('../ssh-proxy-command')
const { buildConnectOptions, isIdentityPublicKey, orderedKeyFiles, resolveKeyFile } = require('./options')
const { askAccountPassword, credentialPrompt } = require('./prompts')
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

async function connectWithCredentials (session, credentials, endpoint) {
  const { upstream, keyName, keyboardOnly } = endpoint
  const options = { ...credentials }
  const settings = { passwordState: {}, ...endpoint, savedPassword: options.password, allowMfaRetry: !keyboardOnly }
  if (keyboardOnly) {
    delete options.password
    delete options.discoverSigningKeys
  }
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
      } else if (!options.signingFiles && !askedPassphrase && err.message.includes('passphrase')) {
        askedPassphrase = true
        const prompt = credentialPrompt(`passphrase for ${keyName || 'privateKey'}`, 'passphrase')
        const [answer] = await session.prompts.ask(prompt, null, upstream)
        if (!answer) throw err
        options.passphrase = answer
        // The same endpoint may still need its account password. Never
        // carry an answer from one discovered candidate to another.
        if (options.privateKey && !options.discoveredSigningKey) settings.passwordState.keyPassphrase = answer
      } else {
        throw err
      }
    }
  }
}

function * configuredCredentials (options, files = options.identityFiles) {
  const multipleCertificates = typeof options.certificate === 'string' && options.certificate.trim().includes('\n')
  if (options.privateKey && (options.agent || options.password || files?.length || multipleCertificates)) {
    // Delay inline key parsing until after agent auth. It overrides
    // privateKeyPath, while IdentityFile entries remain eligible afterwards.
    const { privateKey, ...base } = options
    yield { options: { ...base, inlineSigningKey: privateKey, signingFiles: [...new Set(files || [])].filter(Boolean) } }
    return
  }
  if (!files && options.privateKeyPath && (options.agent || options.password || multipleCertificates)) files = [options.privateKeyPath]
  if (files && !options.privateKey) {
    // The handshake advances these identities on the same connection, even
    // when a password or one-time code has already satisfied the first factor.
    const ordered = orderedKeyFiles(options.privateKeyPath, files)
    yield { options: { ...options, signingFiles: [...new Set(ordered.filter(Boolean))] } }
    return
  }
  yield { options: resolveKeyFile(options, 'privateKey'), keyName: options.privateKeyPath }
}

function * localCredentials (options) {
  const dir = process.env.sshKeysPath
  if (dir && !options.identityFiles && !options.privateKeyPath && !options.privateKey && !options.agentIdentity) {
    const defaultFiles = () => defaultIdentities.map(name => path.join(dir, name))
    if (options.password) {
      // A previously discovered key can have a custom name. For ordinary
      // password logins, only consider standard files when a key is required.
      const discoverSigningKeys = () => options.discoverSshKeysWithPassword === true
        ? localCredentials({ ...options, password: undefined })
        : configuredCredentials(options, defaultFiles())
      yield { options: { ...options, discoverSigningKeys } }
      return
    }
    if (options.agent) {
      // Conventional identity files still work when a desktop agent is empty.
      // Never enumerate unrelated user-named keys after an agent attempt.
      yield * configuredCredentials({ ...options, discoveredSigningKey: true }, defaultFiles())
      return
    }
    let files = []
    try {
      files = fs.readdirSync(dir)
    } catch (err) {
      log.warn('could not list local SSH keys', err.message)
    }
    const paths = files.filter(isIdentityPublicKey).map(file => path.join(dir, file.slice(0, -4)))
    // A standard identity still works if its .pub file was never copied
    // or was removed after the bookmark saved its second factor.
    for (const name of defaultIdentities) {
      if (files.includes(name) && !files.includes(name + '.pub')) paths.push(path.join(dir, name))
    }
    yield * configuredCredentials({ ...options, discoveredSigningKey: true }, paths)
    return
  }
  yield * configuredCredentials(options)
}

async function connectEndpoint (session, base, candidates, settings) {
  const { target, upstream } = settings
  const passwordState = {}
  let lastError
  for await (const { options, keyName } of candidates) {
    try {
      return await connectWithCredentials(session, options, { ...settings, keyName, passwordState })
    } catch (err) {
      if (session.prompts.aborted || typeof err?.message !== 'string') throw err
      if (!options.signingFiles && options !== base && err.message.includes('passphrase')) continue
      if (passwordState.passwordAfterKey || !err.message.includes('All configured authentication methods failed')) throw err
      lastError = err
    }
  }

  // Replacing a saved password cannot help if it was accepted already
  // or if the server will only consider a key at this stage.
  if (passwordState.accepted || (base.password && passwordState.keyRequired)) throw lastError
  // A forwarded endpoint that requires a password first has not tried
  // its explicit key yet. Keep failures of supplied credentials final.
  if (upstream && (base.password || (base.privateKey && !passwordState.requiredFirst))) throw lastError
  // Ask once after exhausting the available credentials. A rejected saved
  // password can contain a spent OTP, so only a fresh answer can be retried.
  const { password, promptId } = await askAccountPassword(session, target, base.username, settings.bookmarkEndpoint, upstream)
  if (!password) throw lastError
  // A prompted password can be the first factor. Keep local identities
  // available for the next stage without introducing them on a remote hop.
  const credentials = upstream ? configuredCredentials : localCredentials
  const input = { ...base, password }
  if (passwordState.keyPassphrase) input.passphrase = passwordState.keyPassphrase
  const retry = credentials(input).next().value.options
  return connectWithCredentials(session, retry, { ...settings, keyName: base.privateKeyPath, passwordPromptId: promptId })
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
    // Legacy hop lists start at the bookmark. New lists end there.
    bookmarkEndpoint: !initOptions.hasHopping || !initOptions.connectionHoppings?.length,
    keyboardOnly: !!initOptions.isMFA
  })
}

module.exports = { connectFirst, connectEndpoint, configuredCredentials }
