const { createHostVerifier } = require('../ssh-known-hosts')
const { credentialPrompt, isLikely2FAPrompts } = require('./prompts')
const { enableX11Forwarding } = require('../x11')

function authOrder (options) {
  if (options.authType === 'agent') return ['agent']
  const methods = ['none']
  if (options.password !== undefined) methods.push('password')
  if (options.privateKey !== undefined) methods.push('publickey')
  if (options.agent !== undefined && !options.skipAgentAuth) methods.push('agent')
  if (options.tryKeyboard) methods.push('keyboard-interactive')
  if (options.privateKey !== undefined &&
      options.localHostname !== undefined && options.localUsername !== undefined) {
    methods.push('hostbased')
  }
  return methods
}

// ssh2 asks for the next method after each rejection. Partial success starts a
// new authentication stage, so methods already tried can be offered again.
function authentication (options, passwordState, requestPassword) {
  const methods = authOrder(options)
  const attempted = new Set()
  let passwordAttempted = false
  let partiallyAuthenticated = false
  let previousMethod
  let prompted = false
  return {
    nextMethod (allowed, partialSuccess, send) {
      if (previousMethod === 'password' && !partialSuccess && !partiallyAuthenticated) {
        passwordState.rejected = true
      }
      if (partialSuccess) {
        partiallyAuthenticated = true
        attempted.clear()
      }
      const offered = allowed?.length ? allowed : methods
      const next = methods.find(method =>
        !attempted.has(method) &&
        (method !== 'password' || !passwordState.rejected || partiallyAuthenticated) &&
        (method !== 'keyboard-interactive' || !options.deferKeyboard || partiallyAuthenticated) &&
        (offered.includes(method) || (method === 'agent' && offered.includes('publickey')))
      )
      previousMethod = next
      if (!next && partiallyAuthenticated && options.authType !== 'agent' &&
          offered.includes('password') && !prompted) {
        // Keep the connection on which the server accepted the signing key.
        prompted = true
        requestPassword(send)
        return
      }
      if (!next) return false
      attempted.add(next)
      if (next === 'password') passwordAttempted = true
      return next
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
  forwardX11, savedPassword, skipHostVerification, allowMfaRetry, passwordState = {}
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

  return new Promise((resolve, reject) => {
    let ready = false
    function fail (err) {
      disconnected = true
      const reason = verificationError || err
      session.prompts.abort(conn, reason)
      reject(reason)
    }
    const auth = authentication(connectOptions, passwordState, send => {
      const username = options.username
      const prompt = credentialPrompt(`password for ${username}@${target.host}`, 'password')
      session.prompts.ask(prompt, null, conn).then(([password]) => {
        if (!disconnected) send(password ? { type: 'password', username, password } : false)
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
      const answers = await session.prompts.ask(prompt, savedPassword, conn)
      if (!disconnected) finish(answers)
    }

    conn.on('keyboard-interactive', (...args) => answerKeyboard(...args).catch(fail))
    if (forwardX11 && x11 === true) {
      enableX11Forwarding(session, conn)
    }
    conn.once('ready', () => {
      ready = true
      resolve(true)
    })
    conn.on('error', fail)
    conn.once('close', () => fail(new Error(ready ? 'SSH connection closed' : 'SSH connection closed before it was ready')))
    conn.connect(options)
  })
}

module.exports = { handshake }
