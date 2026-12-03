const fs = require('fs')
const { utils } = require('@electerm/ssh2')
const { expandKeyPath } = require('./options')
const { agentKeys, certificateIdentity } = require('./agent')
const log = require('../../common/log')
const { createHostVerifier } = require('../ssh-known-hosts')
const { credentialPrompt, isLikely2FAPrompts } = require('./prompts')
const { enableX11Forwarding } = require('../x11')

function authOrder (options) {
  if (options.authType === 'agent') return ['publickey']
  const methods = ['none']
  if (options.password !== undefined) methods.push('password')
  if (options.privateKey !== undefined || options.signingFiles) methods.push('publickey')
  if (options.agent !== undefined && !options.signingFiles) methods.push('agent')
  if (options.tryKeyboard) methods.push('keyboard-interactive')
  if (options.privateKey !== undefined &&
      options.localHostname !== undefined && options.localUsername !== undefined) {
    methods.push('hostbased')
  }
  return methods
}

// ssh2's auth handler accepts parsed signing keys and agent objects. Resolve
// each file only when the server allows publickey and the preceding candidate
// has finished. This preserves any factors already accepted by this server.
async function * signingIdentities (options, askPassphrase) {
  const { username, agent, remainingAgent, certificate } = options
  if (agent) {
    try {
      yield * agentKeys(agent, username)
    } catch (err) {
      if (options.authType === 'agent') throw err
      log.warn('could not list SSH agent identities', err.message)
    }
  }
  for (const file of options.signingFiles || []) {
    if (file === 'none' || file.endsWith('.pub') || agent?.alreadyOfferedFile?.(file)) continue
    let data
    try {
      data = fs.readFileSync(expandKeyPath(file))
    } catch (err) {
      if (err.code !== 'ENOENT') log.warn('could not read configured SSH key', file, err.message)
      continue
    }
    let key = utils.parseKey(data, options.passphrase)
    if (key instanceof Error && /passphrase|decrypt/i.test(key.message)) {
      const passphrase = await askPassphrase(file)
      if (passphrase) key = utils.parseKey(data, passphrase)
    }
    if (Array.isArray(key)) key = key[0]
    if (!key?.isPrivateKey?.()) continue
    const certified = certificate && certificateIdentity(certificate, [key])
    if (certified) yield { type: 'publickey', username, key: certified }
    yield { type: 'publickey', username, key }
  }
  if (remainingAgent) {
    try { yield * agentKeys(remainingAgent, username) } catch (err) { log.warn('could not list remaining SSH agent identities', err.message) }
  }
}

// ssh2 asks for the next method after each rejection. Partial success starts a
// new authentication stage, so methods already tried can be offered again.
function authentication (options, passwordState, requestPassword, requestIdentity) {
  const methods = authOrder(options)
  const attempted = new Set()
  let passwordAttempted = false
  let partiallyAuthenticated = false
  let previousMethod
  let prompted = false
  function nextMethod (allowed, partialSuccess, send) {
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
    if (next === 'publickey' && requestIdentity) {
      requestIdentity(send, () => {
        attempted.add('publickey')
        const fallback = nextMethod(allowed, false, send)
        if (fallback !== undefined) send(fallback)
      })
      return
    }
    attempted.add(next)
    if (next === 'password') passwordAttempted = true
    return next
  }
  return {
    nextMethod,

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
    let missingPassphrase
    function fail (err) {
      disconnected = true
      const reason = verificationError || (missingPassphrase && err.message.includes('All configured authentication methods failed') ? missingPassphrase : err)
      session.prompts.abort(conn, reason)
      reject(reason)
    }
    const identities = (options.signingFiles || options.authType === 'agent') && signingIdentities(options, async file => {
      if (!session.ws && !session.initOptions.interactiveValues) {
        missingPassphrase = new Error('SSH authentication requires an interactive prompt for the passphrase of ' + file)
        return
      }
      const prompt = credentialPrompt('passphrase for ' + file, 'passphrase')
      const [answer] = await session.prompts.ask(prompt, null, conn)
      return answer
    })
    const auth = authentication(connectOptions, passwordState, send => {
      const username = options.username
      const prompt = credentialPrompt(`password for ${username}@${target.host}`, 'password')
      session.prompts.ask(prompt, null, conn).then(([password]) => {
        if (!disconnected) send(password ? { type: 'password', username, password } : false)
      }).catch(fail)
    }, identities && ((send, exhausted) => {
      identities.next().then(({ value, done }) => {
        if (disconnected) return
        if (done) exhausted()
        else send(value)
      }).catch(fail)
    }))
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
    conn.on('error', err => {
      if (!ready && options.signingFiles && err.level === 'agent') {
        // ssh2 advances to the next auth method after emitting this error.
        // A socket failure leaves every configured file eligible for fallback.
        options.agent?.available?.clear()
      } else {
        fail(err)
      }
    })
    conn.once('close', () => fail(new Error(ready ? 'SSH connection closed' : 'SSH connection closed before it was ready')))
    conn.connect(options)
  })
}

module.exports = { handshake }
