// Register locally. Only the OPAQUE login messages cross the LAN.
const opaque = require('@serenity-kit/opaque')
const { createHmac, timingSafeEqual, randomBytes } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')

const userIdentifier = 'electerm-remote'
const lifetime = 30 * 60 * 1000

async function register (password) {
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 256) {
    throw new Error('Use a password with 12 to 256 characters.')
  }
  await opaque.ready
  return createRecord(password)
}

function createRecord (password) {
  const serverSetup = opaque.server.createSetup()
  const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password })
  const { registrationResponse } = opaque.server.createRegistrationResponse({
    serverSetup, userIdentifier, registrationRequest
  })
  const { registrationRecord } = opaque.client.finishRegistration({
    password, clientRegistrationState, registrationResponse
  })
  return { serverSetup, registrationRecord }
}

// One in-memory password per desktop document, independent of viewer
// sessions. Check the clock on access so a sleeping UI cannot extend it.
function createTemporaryPassword () {
  let current, record
  function display (refresh = false) {
    const now = Date.now()
    if (refresh || !current || now >= current.expiresAt) {
      current = { password: randomBytes(12).toString('base64url'), expiresAt: now + lifetime }
      record = undefined
    }
    return current
  }
  function registration () {
    const issued = display()
    if (!record) {
      record = createRecord(issued.password)
      record.isCurrent = () => current === issued && Date.now() < issued.expiresAt
    }
    return record
  }
  return { display, registration }
}

// Older profiles store just the encrypted static registration. Enabling
// both wraps that same registration without persisting a temporary one.
async function passwordMode () {
  const saved = await require('./last-state').get('remotePassword')
  if (!saved) return 'temporary'
  return saved.staticRecord ? 'both' : 'static'
}

async function setPassword ({ password, allowTemporary }) {
  const state = require('./last-state')
  if (password === null) {
    await state.clear('remotePassword')
    await state.clear('remoteLinkSeed')
    return 'temporary'
  }
  let staticRecord
  if (password === undefined) {
    const saved = await state.get('remotePassword')
    staticRecord = saved?.staticRecord || saved
    if (typeof staticRecord !== 'string' || !staticRecord) throw new Error('Set a static password first.')
  } else {
    const record = await register(password)
    staticRecord = require('./safe-storage').safeEncrypt(JSON.stringify(record))
  }
  const both = allowTemporary === true
  await state.set('remotePassword', both ? { staticRecord } : staticRecord)
  return both ? 'both' : 'static'
}

async function readRegistration () {
  const saved = await require('./last-state').read('remotePassword')
  await opaque.ready
  let record
  if (saved) {
    try {
      record = JSON.parse(require('./safe-storage').safeDecrypt(saved.staticRecord || saved))
    } catch {}
    if (!record?.serverSetup || !record.registrationRecord) {
      throw new Error('Could not read the static password. Set a new password or switch to temporary passwords.')
    }
  }
  return { record, allowTemporary: !saved || !!saved.staticRecord, saved }
}

async function credentials (temporary) {
  const { record, allowTemporary, saved } = await readRegistration()
  if (allowTemporary) temporary.display()
  // Another instance sharing this profile can replace the password or mode
  // while this window is waiting. Compare the stored value without decrypting it.
  const isCurrent = async () => isDeepStrictEqual(saved, await require('./last-state').read('remotePassword'))
  return { record, temporary: allowTemporary ? temporary : undefined, isCurrent }
}

// The address stays stable across password updates. Removing the static
// password retires this identity. Only the derived per-server key leaves
// the main process, never the seed or password registration.
let initializing
async function hostKey (server) {
  const state = require('./last-state')
  const { safeEncrypt, safeDecrypt } = require('./safe-storage')
  async function load () {
    const saved = await state.read('remoteLinkSeed')
    if (saved) {
      const seed = safeDecrypt(saved)
      if (!/^[a-f0-9]{64}$/.test(seed)) throw new Error('Could not read the remote host identity.')
      return seed
    }
    const seed = randomBytes(32).toString('hex')
    await state.set('remoteLinkSeed', safeEncrypt(seed))
    return seed
  }
  initializing ??= load().finally(() => { initializing = undefined })
  return createHmac('sha256', await initializing).update(server).digest('hex')
}

// Bind both proofs to this TLS connection before exchanging WebRTC
// descriptions. The self-signed certificate alone does not identify a host.
function proof (sessionKey, socket, role) {
  const binding = socket.exportKeyingMaterial(32, 'EXPORTER-Electerm-Remote-v2')
  return createHmac('sha256', Buffer.from(sessionKey, 'base64url'))
    .update(role).update(binding).digest('base64url')
}

function verify (actual, expected) {
  if (typeof actual !== 'string' || Buffer.byteLength(actual) !== expected.length ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    throw new Error('Authentication failed.')
  }
}

function hostLogin (socket, record, start, temporaryRecord) {
  const records = temporaryRecord ? [record, temporaryRecord] : [record]
  const requests = temporaryRecord ? start : [start]
  if (!Array.isArray(requests) || requests.length !== records.length) throw new Error('Invalid login request.')
  const logins = records.map(({ serverSetup, registrationRecord }, i) => opaque.server.startLogin({
    serverSetup, registrationRecord, userIdentifier, startLoginRequest: requests[i]
  }))
  return {
    loginResponse: temporaryRecord ? logins.map(item => item.loginResponse) : logins[0].loginResponse,
    finish ({ finishLoginRequest, viewerProof, temporary }) {
      const index = temporary === true ? 1 : 0
      const { serverLoginState } = logins[index]
      // Expiration or a manual refresh can occur during authentication.
      if (records[index].isCurrent && !records[index].isCurrent()) throw new Error('Password expired.')
      const { sessionKey } = opaque.server.finishLogin({ serverLoginState, finishLoginRequest })
      verify(viewerProof, proof(sessionKey, socket, 'viewer'))
      return proof(sessionKey, socket, 'host')
    }
  }
}

async function viewerLogin (password) {
  if (!password || typeof password !== 'string' || password.length > 256) throw new Error('Enter a remote password.')
  await opaque.ready
  // Each registration gets an independent OPAQUE exchange. The viewer
  // supplies one password and completes only the matching exchange.
  const logins = [opaque.client.startLogin({ password })]
  return {
    start (both) {
      if (!both) return logins[0].startLoginRequest
      logins.push(opaque.client.startLogin({ password }))
      return logins.map(item => item.startLoginRequest)
    },
    finish (socket, response) {
      const responses = logins.length === 2 ? response : [response]
      if (!Array.isArray(responses) || responses.length !== logins.length) throw new Error('Invalid login response.')
      let result, temporary
      for (const [i, { clientLoginState }] of logins.entries()) {
        result = opaque.client.finishLogin({ clientLoginState, loginResponse: responses[i], password })
        if (result) {
          temporary = i === 1
          break
        }
      }
      if (!result) throw new Error('Authentication failed.')
      const { finishLoginRequest, sessionKey } = result
      return {
        request: { finishLoginRequest, viewerProof: proof(sessionKey, socket, 'viewer'), temporary },
        check: hostProof => verify(hostProof, proof(sessionKey, socket, 'host'))
      }
    }
  }
}

module.exports = { register, hostKey, createTemporaryPassword, passwordMode, setPassword, credentials, hostLogin, viewerLogin }
