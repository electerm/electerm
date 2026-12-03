const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const appOptions = require('./app-options')
const { userNoEncryptConfigId } = require('../../../app/common/constants')
const defaultUserName = require('../../../app/common/default-user-name')

/**
 * Seed the isolated database with the app's own no-encrypt config row.
 *
 * Same shape src/app/lib/sqlite.js creates: the `data` table lives in
 * electerm_data.db, and `allowMultiInstance` is one of the
 * configNoEncryptFields from src/app/lib/user-config-controller.js.
 */
function seedIsolatedData (dataPath) {
  const dbFolder = join(dataPath, 'users', defaultUserName)
  mkdirSync(dbFolder, { recursive: true })
  const db = new DatabaseSync(join(dbFolder, 'electerm_data.db'))
  try {
    db.exec('CREATE TABLE IF NOT EXISTS data (_id TEXT PRIMARY KEY, data TEXT)')
    db
      .prepare('INSERT OR REPLACE INTO data (_id, data) VALUES (?, ?)')
      .run(userNoEncryptConfigId, JSON.stringify({ allowMultiInstance: true }))
  } finally {
    db.close()
  }
}

function isolatedAppOptions (root) {
  const dataPath = join(root, 'data')
  const home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  if (process.platform === 'win32') {
    // Electron resolves these known folders relative to the isolated USERPROFILE.
    mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true })
    mkdirSync(join(home, 'AppData', 'Local'), { recursive: true })
  }
  seedIsolatedData(dataPath)
  return {
    ...appOptions,
    args: [...appOptions.args.filter(arg => !arg.startsWith('--user-data-dir=')), '--user-data-dir=' + join(root, 'profile')],
    env: { ...appOptions.env, HOME: home, USERPROFILE: home, DATA_PATH: dataPath, TMPDIR: root }
  }
}

module.exports = { isolatedAppOptions, seedIsolatedData }
