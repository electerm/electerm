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
const managedFile = path.join(profile, 'desktop-password.managed')
let legacyCredentials

function markManaged () {
  if (!fs.existsSync(managedFile)) fs.closeSync(fs.openSync(managedFile, 'a', 0o600))
}

exports.initPassword = async credentials => {
  legacyCredentials = credentials
  // Older file-based profiles already have a verifier and can be read-only.
  if (fs.existsSync(verifierFile)) {
    try {
      markManaged()
    } catch (err) {
      legacyCredentials = null
      log.warn('Could not mark the desktop password profile at', managedFile, err.code)
    }
  }

  // Only the OS launch arguments of a new main process can request recovery.
  // A second-instance message or a renderer login cannot select this path.
  if (process.argv.includes('--reset-app-password') && !readCredentials()) {
    try {
      await setPassword('')
    } catch (err) {
      log.warn('Could not reset the desktop password verifier at', verifierFile, err.code)
    }
  }
}

function recoveryRequired (reason) {
  log.warn('Could not read the desktop password verifier at', verifierFile, reason,
    'Restore the file and reload, or quit all instances and launch Electerm with --reset-app-password.')
  return null
}

function readCredentials () {
  let stored
  try {
    stored = fs.readFileSync(verifierFile, 'utf8')
  } catch (err) {
    // Only pre-migration profiles can use their startup DB credentials.
    // Once managed, a missing verifier has the same meaning across restarts.
    if (err.code === 'ENOENT' && legacyCredentials && !fs.existsSync(managedFile)) return legacyCredentials
    return recoveryRequired(err.code)
  }
  const plain = safeDecrypt(stored)
  if (plain.startsWith('v2:safe:')) return recoveryRequired('OS key storage could not decrypt the file')
  let credentials
  try {
    credentials = JSON.parse(plain)
  } catch {
    // A parser error can quote part of the verifier.
    return recoveryRequired('Invalid JSON')
  }
  if (credentials?.hashedPassword === '' && credentials.salt === '') return credentials
  if (typeof credentials?.hashedPassword !== 'string' || !/^[0-9a-f]{128}$/.test(credentials.hashedPassword) ||
    typeof credentials.salt !== 'string' || !/^[0-9a-f]{32}$/.test(credentials.salt)) {
    return recoveryRequired('Invalid verifier format')
  }
  return credentials
}

exports.getPasswordState = () => {
  const credentials = readCredentials()
  return { required: !credentials || !!credentials.hashedPassword, recoveryFile: credentials ? undefined : verifierFile }
}
exports.requiresPassword = () => exports.getPasswordState().required

function hash (password, salt) {
  return pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex')
}

exports.checkPassword = function checkPassword (password) {
  if (!password) return false
  const credentials = readCredentials()
  return !!credentials?.salt && hash(password, credentials.salt) === credentials.hashedPassword
}

async function setPassword (password) {
  const salt = password === '' ? '' : randomBytes(16).toString('hex')
  const credentials = { salt, hashedPassword: salt ? hash(password, salt) : '' }
  const tmp = verifierFile + '.' + randomUUID()
  try {
    fs.writeFileSync(tmp, safeEncrypt(JSON.stringify(credentials)), { mode: 0o600, flag: 'wx' })
    markManaged()
    fs.renameSync(tmp, verifierFile)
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

exports.setPassword = setPassword
