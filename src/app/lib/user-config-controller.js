/**
 * user-controll.json controll
 */

const { dbAction } = require('./db')
const { userConfigId, userNoEncryptConfigId } = require('../common/constants')
const { getDbConfig } = require('./get-config')
const globalState = require('./glob-state')
const log = require('../common/log')
const legacyAIFields = Object.keys(require('../common/ai-config-defaults.json'))

const configNoEncryptFields = ['allowMultiInstance']

function cleanMigratedConfig (config) {
  if ('activeAIConfigId' in config) {
    for (const field of legacyAIFields) {
      delete config[field]
    }
  }
  return config
}

function hasNoEncryptFields (userConfig) {
  for (const f of configNoEncryptFields) {
    if (f in userConfig) {
      return true
    }
  }
  return false
}

function sharedSettings (values = globalState.get('config')) {
  const config = { ...values }
  for (const key of ['_id', 'host', 'terminalTypes', 'tokenElecterm', 'port', 'server',
    'requireAuth', 'salt', 'hashedPassword']) delete config[key]
  return config
}

exports.sharedSettings = sharedSettings

async function saveUserConfig (userConfig) {
  const q = {
    _id: userConfigId
  }
  userConfig = sharedSettings(userConfig)
  // `debug` is the one setting that changes the log level itself, and the app
  // is already running when it is flipped -- apply it here so the trace shows
  // up without a restart (the server child picks it up per session, see
  // ../server/session-ssh.js)
  if ('debug' in userConfig) {
    log.setDebugMode(!!userConfig.debug)
  }
  const conf = await getDbConfig()
  if (hasNoEncryptFields(userConfig)) {
    const q1 = {
      _id: userNoEncryptConfigId
    }
    const noEncryptConfig = {}
    for (const f of configNoEncryptFields) {
      if (f in userConfig) {
        noEncryptConfig[f] = userConfig[f]
      }
    }
    await dbAction('data', 'update', q1, noEncryptConfig, {
      upsert: true
    })
  }
  const result = await dbAction('data', 'update', q, cleanMigratedConfig({
    ...q,
    ...conf,
    ...userConfig
  }), {
    upsert: true
  })
  globalState.set('config', cleanMigratedConfig({ ...globalState.get('config'), ...userConfig }))
  return result
}

// Each save reads and merges the last persisted settings. Serialize that
// read/write pair across windows so a stale save cannot undo an AI migration.
let pendingSave = Promise.resolve()

exports.saveUserConfig = userConfig => {
  const save = pendingSave.then(() => saveUserConfig(userConfig))
  pendingSave = save.catch(() => {})
  return save
}
