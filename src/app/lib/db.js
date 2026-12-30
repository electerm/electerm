/**
 * db loader
 * Provides electron-related environment to nedb/sqlite modules
 */

const useNedb = require('./use-nedb')
const { appPath, defaultUserName } = require('../common/app-props')
const { safeEncrypt, safeDecrypt } = require('./safe-storage')

const encOpts = { enc: safeEncrypt, dec: safeDecrypt }

if (useNedb) {
  const { createDb } = require('./nedb')
  module.exports = createDb(appPath, defaultUserName, encOpts)
} else {
  const { createDb } = require('./sqlite')
  module.exports = createDb(appPath, defaultUserName, encOpts)
}
