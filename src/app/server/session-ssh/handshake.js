const generate = require('../../common/uid')
const { availableAgentKeys, signingIdentities, discoveredSigningIdentities } = require('./signing-identities')
const { createHostVerifier } = require('../ssh-known-hosts')
const { askAccountPassword, credentialPrompt, isLikely2FAPrompts, passwordPrompt } = require('./prompts')
const { enableX11Forwarding } = require('../x11')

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
        isLikely2FAPrompts(prompts, keywords) &&
        prompts.some(p => !p.echo && (p.prompt || '').toLowerCase().includes('password'))
    }
  }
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
  let keyboardPasswordPrompt
  let keyboardAutoPassword = false
  return new Promise((resolve, reject) => {
    let ready = false
    let lastSigningError
    function fail (err) {
      disconnected = true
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
      askAccountPassword(session, target, options.username, bookmarkEndpoint, conn, acceptedDiscoveredKey).then(answer => {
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
      if (ignoreKeyboardInteractive) {
        return finish((prompts || []).map((_, i) => i === 0 ? (options.password || '') : ''))
      }
      if (allowMfaRetry && auth.shouldRetryWithoutPassword(prompts, keyword2FA)) {
        throw new Error('2FA_RETRY')
      }
      const prompt = { name, instructions, instructionsLang, prompts }
      // A server that offers keyboard-interactive (OpenSSH with PAM, for
      // example) asks for the account password here instead of through the
      // password method. Offer to save it just like askAccountPassword does,
      // but only for a single plain password question: a combined
      // password+code prompt cannot be stored as a password.
      const { bookmarkPasswordRequest, isMFA, interactiveValues } = session.initOptions
      const passwordQuestion = passwordPrompt(prompt, keyword2FA)
      const saveable = bookmarkEndpoint && options.username && bookmarkPasswordRequest &&
        !isMFA && !interactiveValues && !savedPassword &&
        passwordQuestion && !isLikely2FAPrompts(prompts, keyword2FA)
      let promptId
      if (saveable) {
        promptId = generate()
        prompt.bookmarkPasswordRequest = bookmarkPasswordRequest
        prompt.bookmarkUsername = options.username
        if (auth.discoveredKeyAccepted()) prompt.discoverSshKeysWithPassword = true
        keyboardPasswordPrompt = promptId
      } else if (savedPassword && !interactiveValues && passwordQuestion) {
        // ask() answers this round with the saved password. When that password
        // came from a prompt on this login (a rejected bookmark password was
        // replaced), it authenticated the session and can be saved.
        keyboardAutoPassword = true
      }
      const answers = await session.prompts.ask(prompt, savedPassword, conn, promptId)
      if (!disconnected) finish(answers)
    }

    conn.on('keyboard-interactive', (...args) => answerKeyboard(...args).catch(fail))
    if (forwardX11 && x11 === true) {
      enableX11Forwarding(session, conn)
    }
    conn.once('ready', () => {
      ready = true
      if (bookmarkEndpoint) {
        const accepted = auth.authenticatedPasswordPrompt() || keyboardPasswordPrompt ||
          (keyboardAutoPassword ? passwordPromptId : undefined)
        if (accepted) session.acceptedPasswordPrompt = accepted
      }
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
