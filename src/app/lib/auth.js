const { pbkdf2Sync, randomBytes, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { appPath, defaultUserName } = require('../common/app-props')
const { userConfigId } = require('../common/constants')
const { dbAction } = require('./db')
const log = require('../common/log')
const { safeEncrypt, safeDecrypt } = require('./safe-storage')

const profile = path.resolve(process.env.DATA_PATH || path.join(appPath, 'electerm'), 'users', defaultUserName)
const verifierFile = path.join(profile, 'desktop-password.enc')
let legacyCredentials
let hasProfileVerifier = false

// Profiles from earlier versions only have the encrypted userConfig row.
// Snapshot it once. Only the authorized Settings action publishes a replacement,
// so two instances starting together cannot overwrite an intervening change.
exports.initPassword = credentials => { legacyCredentials = credentials }

function readCredentials () {
  try {
    const stored = fs.readFileSync(verifierFile, 'utf8')
    hasProfileVerifier = true
    const credentials = JSON.parse(safeDecrypt(stored))
    if (typeof credentials?.hashedPassword !== 'string' || typeof credentials.salt !== 'string' ||
      !!credentials.hashedPassword !== !!credentials.salt) {
      throw new Error('Invalid verifier format')
    }
    return credentials
  } catch (err) {
    if (err.code === 'ENOENT' && !hasProfileVerifier) return legacyCredentials
    // Unreadable credentials keep the login screen locked, including when
    // shouldAuth is servicing a synchronous preload request.
    log.error('Could not read the desktop password verifier:', err.code || err.name)
    return null
  }
}

exports.requiresPassword = () => {
  const credentials = readCredentials()
  return !credentials || !!credentials.hashedPassword
}

function hash (password, salt) {
  return pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex')
}

exports.checkPassword = function checkPassword (password) {
  if (!password) return false
  const credentials = readCredentials()
  return !!credentials?.salt && hash(password, credentials.salt) === credentials.hashedPassword
}

exports.setPassword = async function setPassword (password) {
  const salt = password === '' ? '' : randomBytes(16).toString('hex')
  const credentials = { salt, hashedPassword: salt ? hash(password, salt) : '' }
  const tmp = verifierFile + '.' + randomUUID()
  try {
    fs.writeFileSync(tmp, safeEncrypt(JSON.stringify(credentials)), { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, verifierFile)
    hasProfileVerifier = true
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  // Rename commits the password for all running instances, including NeDB
  // instances with a cached config. Keep a compatibility copy for older app
  // versions and DB-only backups without making login depend on a second write.
  try {
    const q = { _id: userConfigId }
    const userConfig = await dbAction('data', 'findOne', q) || {}
    const current = readCredentials()
    if (current) await dbAction('data', 'update', q, { ...q, ...userConfig, ...current }, { upsert: true })
  } catch (err) {
    log.warn('Could not update the legacy desktop password record:', err.message)
  }
  return true
}
