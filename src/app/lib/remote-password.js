// Register locally. Only the OPAQUE login messages cross the LAN.
const opaque = require('@serenity-kit/opaque')
const { createHmac, timingSafeEqual, randomBytes } = require('node:crypto')

const userIdentifier = 'electerm-remote'

async function register (password) {
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 256) {
    throw new Error('Use a password with 12 to 256 characters.')
  }
  await opaque.ready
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

async function setPassword (password) {
  const state = require('./last-state')
  if (password === null) return state.clear('remotePassword')
  const record = await register(password)
  return state.set('remotePassword', require('./safe-storage').safeEncrypt(JSON.stringify(record)))
}

async function credentials () {
  const saved = await require('./last-state').get('remotePassword')
  if (saved) {
    await opaque.ready
    try {
      const record = JSON.parse(require('./safe-storage').safeDecrypt(saved))
      if (record?.serverSetup && record.registrationRecord) return { record }
    } catch {}
    throw new Error('Could not read the static password. Set a new password or switch to temporary passwords.')
  }
  const temporary = randomBytes(12).toString('base64url')
  return { temporary, record: await register(temporary) }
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

function hostLogin (socket, record, startLoginRequest) {
  const { loginResponse, serverLoginState } = opaque.server.startLogin({
    ...record, userIdentifier, startLoginRequest
  })
  return {
    loginResponse,
    finish ({ finishLoginRequest, viewerProof }) {
      const { sessionKey } = opaque.server.finishLogin({ serverLoginState, finishLoginRequest })
      verify(viewerProof, proof(sessionKey, socket, 'viewer'))
      return proof(sessionKey, socket, 'host')
    }
  }
}

async function viewerLogin (password) {
  if (!password || typeof password !== 'string' || password.length > 256) throw new Error('Enter a remote password.')
  await opaque.ready
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password })
  return {
    startLoginRequest,
    finish (socket, loginResponse) {
      const result = opaque.client.finishLogin({ clientLoginState, loginResponse, password })
      if (!result) throw new Error('Authentication failed.')
      const { finishLoginRequest, sessionKey } = result
      return {
        request: { finishLoginRequest, viewerProof: proof(sessionKey, socket, 'viewer') },
        check: hostProof => verify(hostProof, proof(sessionKey, socket, 'host'))
      }
    }
  }
}

module.exports = { register, setPassword, credentials, hostLogin, viewerLogin }
