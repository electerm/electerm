const { userConfigId } = require('../common/constants')
const { dbAction } = require('./db')

// The startup verifier belongs to main and can be replaced through the
// authenticated settings action. Generic database writes cannot grant a login.
let passwordHash
exports.setPasswordHash = hash => { passwordHash = hash }
exports.requiresPassword = () => !!passwordHash

function hashPassword (password) {
  const crypto = require('crypto')
  const salt = crypto.randomBytes(16).toString('hex')
  const hashedPassword = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex')
  return { salt, hashedPassword }
}

function comparePasswords (password, salt, hashedPassword) {
  const crypto = require('crypto')
  const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex')
  return hash === hashedPassword
}

exports.setPassword = async function setPassword (password) {
  const q = {
    _id: userConfigId
  }
  const userConfig = await dbAction('data', 'findOne', q) || {}
  const credentials = password === '' ? { salt: '', hashedPassword: '' } : hashPassword(password)
  await dbAction('data', 'update', q, { ...q, ...userConfig, ...credentials }, { upsert: true })
  passwordHash = credentials.hashedPassword
  return true
}

exports.checkPassword = async function checkPassword (password) {
  if (!password) {
    return false
  }
  const q = {
    _id: userConfigId
  }
  const { salt, hashedPassword } = await dbAction('data', 'findOne', q) || {}
  return !!salt && hashedPassword === passwordHash && comparePasswords(password, salt, hashedPassword)
}
