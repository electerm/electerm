const generate = require('../../common/uid')
const { availableAgentKeys, signingIdentities, discoveredSigningIdentities } = require('./signing-identities')
const { createHostVerifier } = require('../ssh-known-hosts')
const {
  askAccountPassword, isPasswordField, credentialPrompt, isLikely2FAPrompts, passwordPrompt, combinedPasswordPrompt
} = require('./prompts')
const { enableX11Forwarding } = require('../x11')
const { NegotiationError } = require('@electerm/ssh2')

function authOrder (options) {
  const methods = ['none']
  // A selected agent signer takes precedence over a saved password. An
  // unfiltered system agent keeps its usual place after the saved credentials.
  const preferredAgent = options.agent && (!options.password || typeof options.agent !== 'string')
  if (preferredAgent) methods.push('agent')
  if (options.password) methods.push('password')
  if (options.privateKey !== undefined || options.signingFiles || options.remainingAgent) methods.push('publickey')
  if (options.agent && !preferredAgent) methods.push('agent')
  if (options.discoverSigningKeys) methods.push('discovered-key')
  if (options.tryKeyboard) methods.push('keyboard-interactive')
  if (options.privateKey !== undefined &&
      options.localHostname !== undefined && options.localUsername !== undefined) {
    methods.push('hostbased')
  }
  return methods
}

// ssh2 asks for the next method after each rejection. Partial success starts a
// new authentication stage, so methods already tried can be offered again.
function authentication (options, passwordState, passwordPromptId, requestPassword, requestIdentity) {
  const methods = authOrder(options)
  const attempted = new Set()
  let passwordAttempted = false
  let partiallyAuthenticated = false
  let lastPasswordPrompt
  let acceptedDiscoveredKey = false
  let acceptedPasswordPrompt
  let previousMethod
  let passwordPrompts = 0
  function nextMethod (allowed, partialSuccess, send) {
    if (previousMethod === 'none') {
      passwordState.requiredFirst = allowed?.length === 1 && allowed[0] === 'password'
    }
    if (previousMethod === 'password' && !partialSuccess && !partiallyAuthenticated) {
      passwordState.rejected = true
    }
    if (partialSuccess) {
      if (previousMethod === 'password' && allowed?.includes('publickey')) passwordState.accepted = true
      if (allowed?.includes('password') && ['publickey', 'agent', 'discovered-key'].includes(previousMethod)) {
        passwordState.passwordAfterKey = true
      }
      if (previousMethod === 'publickey' && options.discoveredSigningKey) acceptedDiscoveredKey = true
      if (lastPasswordPrompt) acceptedPasswordPrompt = lastPasswordPrompt
      partiallyAuthenticated = true
      attempted.clear()
    }
    lastPasswordPrompt = undefined
    const offered = allowed?.length ? allowed : methods
    passwordState.keyRequired = allowed?.length === 1 && allowed[0] === 'publickey'
    const next = methods.find(method =>
      !attempted.has(method) &&
      (method !== 'discovered-key' || passwordState.keyRequired || options.discoverSshKeysWithPassword === true) &&
      (method !== 'password' || !passwordState.rejected || partiallyAuthenticated) &&
      (offered.includes(method) || (['agent', 'discovered-key'].includes(method) && offered.includes('publickey')))
    )
    previousMethod = next
    // Allow one correction on this connection, counting a saved password
    // as the first attempt. Reconnecting would require signing again.
    const promptLimit = passwordState.passwordAfterKey && !options.password ? 2 : 1
    if (!next && partiallyAuthenticated &&
        offered.includes('password') && passwordPrompts < promptLimit) {
      passwordPrompts++
      requestPassword(({ password, promptId }) => {
        lastPasswordPrompt = promptId
        send(password ? { type: 'password', username: options.username, password } : false)
      }, acceptedDiscoveredKey)
      return
    }
    if (!next) return false
    if (next === 'agent' || next === 'discovered-key' || (next === 'publickey' && (options.signingFiles || options.remainingAgent))) {
      requestIdentity(next, send, () => {
        attempted.add(next)
        const fallback = nextMethod(allowed, false, send)
        if (fallback !== undefined) send(fallback)
      })
      return
    }
    attempted.add(next)
    if (next === 'password') {
      passwordAttempted = true
      lastPasswordPrompt = passwordPromptId
    }
    return next
  }
  return {
    nextMethod,
    // Like the password method, a keyboard answer only counts if this
    // method succeeds. nextMethod clears it on rejection and retains it
    // on partial success. Later OTP rounds stay within the same method.
    recordKeyboardPassword (promptId) {
      lastPasswordPrompt = promptId
    },
    authenticatedPasswordPrompt () {
      return acceptedPasswordPrompt || lastPasswordPrompt
    },
    discoveredKeyAccepted () {
      return acceptedDiscoveredKey
    },

    // Only restart a combined password/code exchange when we sent the password
    // method and it failed outright. A code-only challenge belongs to this login.
    shouldRetryWithoutPassword (prompts, keywords) {
      return passwordAttempted && !partiallyAuthenticated && options.password &&
        isLikely2FAPrompts(prompts, keywords) && prompts.some(isPasswordField)
    }
  }
}

// Compatibility with ssh2 1.26.1, which only exposes the proposal in the
// initial handshake trace. Remove once the dependency ships NegotiationError.
function captureServerOffer (conn, setOffer) {
  const protocol = conn._protocol
  if (!protocol) return
  const debug = protocol._debug
  protocol._debug = message => {
    debug?.(message)
    if (message.startsWith('Handshake: (remote) ')) {
      const names = /^Handshake: \(remote\) [^:]+: (.*)$/.exec(message)?.[1]
      setOffer(names?.split(','))
    }
  }
  conn.once('handshake', () => {
    protocol._debug = debug
    setOffer(undefined)
  })
}

function displayOffer (names) {
  if (!Array.isArray(names)) return
  // Peer-supplied names may include base64 suffixes. Keep display text bounded.
  let list = ''
  for (const name of names) {
    if (typeof name !== 'string' || !/^[\w@.+/=-]{1,64}$/.test(name)) continue
    const next = list ? list + ',' + name : name
    if (next.length > 1024 - 4) return list + ',...'
    list = next
  }
  return list || undefined
}

function handshake (session, conn, connectOptions, target, {
  forwardX11, bookmarkEndpoint, savedPassword, skipHostVerification, allowMfaRetry, passwordState = {}, passwordPromptId
}) {
  const { ignoreKeyboardInteractive, keyword2FA, x11 } = session.initOptions
  let verificationError
  let disconnected = false
  const options = { ...connectOptions }
  if (skipHostVerification && options.sock) {
    delete options.hostVerifier
  } else {
    options.hostVerifier = createHostVerifier({
      ...target,
      async confirm (prompt) {
        // Reading known_hosts is asynchronous. The transport may have closed
        // before the verifier discovers that it needs to ask for confirmation.
        if (disconnected) return false
        const results = await session.prompts.ask(prompt, undefined, conn)
        return !disconnected && results?.[0] === (prompt.confirmResult || 'trust')
      },
      onError (err) { verificationError = err }
    })
  }

  let discoveredKeys
  return new Promise((resolve, reject) => {
    let ready = false
    let lastSigningError
    let legacyOffer
    function fail (err) {
      disconnected = true
      if (err.level === 'handshake' && err.message?.startsWith('Handshake failed: no matching ')) {
        err.code = 'ERR_SSH_ALGORITHMS'
        err.serverAlgorithms = displayOffer(err.remoteAlgorithms ?? legacyOffer)
      }
      const exhausted = err.message?.includes('All configured authentication methods failed')
      const reason = verificationError || (exhausted && lastSigningError) || err
      session.prompts.abort(conn, reason)
      reject(reason)
    }
    async function askPassphrase (file) {
      if (!session.ws && !session.initOptions.interactiveValues) {
        lastSigningError = new Error('SSH authentication requires an interactive prompt for the passphrase of ' + file)
        return
      }
      const prompt = credentialPrompt('passphrase for ' + file, 'passphrase')
      const [answer] = await session.prompts.ask(prompt, null, conn)
      return answer
    }
    discoveredKeys = discoveredSigningIdentities(options.discoverSigningKeys, askPassphrase)
    const signers = {
      agent: options.agent && availableAgentKeys(options.agent, options.username),
      publickey: signingIdentities(options, askPassphrase),
      'discovered-key': discoveredKeys
    }
    const auth = authentication(connectOptions, passwordState, passwordPromptId, (send, acceptedDiscoveredKey) => {
      const canSave = bookmarkEndpoint && !passwordState.combinedPassword
      askAccountPassword(session, target, options.username, canSave, conn, acceptedDiscoveredKey).then(answer => {
        if (!disconnected) send(answer)
      }).catch(fail)
    }, (method, send, exhausted) => {
      signers[method].next().then(({ value, done }) => {
        if (disconnected) return
        if (done) exhausted()
        else send(value)
      }).catch(fail)
    })
    options.authHandler = auth.nextMethod

    async function answerKeyboard (name, instructions, instructionsLang, prompts, finish) {
      if (disconnected) return
      const prompt = { name, instructions, instructionsLang, prompts }
      // A retry can repeat just the field label, dropping the original
      // instructions to append a code. Keep this decision per endpoint.
      if (combinedPasswordPrompt(prompt, keyword2FA)) {
        passwordState.combinedPassword = true
        auth.recordKeyboardPassword(undefined)
      }
      if (ignoreKeyboardInteractive) {
        return finish((prompts || []).map((_, i) => i === 0 ? (options.password || '') : ''))
      }
      if (allowMfaRetry && auth.shouldRetryWithoutPassword(prompts, keyword2FA)) {
        throw new Error('2FA_RETRY')
      }
      // A server that offers keyboard-interactive (OpenSSH with PAM, for
      // example) asks for the account password here instead of through the
      // password method. Offer to save it just like askAccountPassword does,
      // but only for a single plain password question: a combined
      // password+code prompt cannot be stored as a password.
      const { bookmarkPasswordRequest, isMFA, interactiveValues } = session.initOptions
      const passwordQuestion = !passwordState.combinedPassword && passwordPrompt(prompt, keyword2FA)
      const saveable = bookmarkEndpoint && options.username && bookmarkPasswordRequest &&
        !isMFA && !interactiveValues && !savedPassword && passwordQuestion
      let promptId
      if (saveable) {
        promptId = generate()
        prompt.bookmarkPasswordRequest = bookmarkPasswordRequest
        prompt.bookmarkUsername = options.username
        if (auth.discoveredKeyAccepted()) prompt.discoverSshKeysWithPassword = true
      }
      const answers = await session.prompts.ask(prompt, savedPassword, conn, promptId)
      // A retry may auto-fill the answer to an earlier account prompt.
      if (passwordQuestion && !interactiveValues) {
        auth.recordKeyboardPassword(savedPassword ? passwordPromptId : promptId)
      }
      if (!disconnected) finish(answers)
    }

    if (!NegotiationError) {
      conn.once('connect', () => captureServerOffer(conn, names => { legacyOffer = names }))
    }
    conn.on('keyboard-interactive', (...args) => answerKeyboard(...args).catch(fail))
    if (forwardX11 && x11 === true) {
      enableX11Forwarding(session, conn)
    }
    conn.once('ready', () => {
      ready = true
      if (bookmarkEndpoint) session.acceptedPasswordPrompt = auth.authenticatedPasswordPrompt()
      resolve(true)
    })
    conn.on('error', err => {
      if (!ready && !session.prompts.aborted && err.level === 'agent') {
        // ssh2 advances to the next auth method after emitting this error.
        // A socket failure leaves every configured file eligible for fallback.
        options.agent?.available?.clear()
      } else {
        fail(err)
      }
    })
    conn.once('close', () => fail(new Error(ready ? 'SSH connection closed' : 'SSH connection closed before it was ready')))
    conn.connect(options)
  }).finally(() => discoveredKeys?.return())
}

module.exports = { handshake }
