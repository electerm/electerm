const { mkdirSync, writeFileSync, copyFileSync, appendFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { userNoEncryptConfigId } = require('../../../app/common/constants')
const defaultUserName = require('../../../app/common/default-user-name')

/**
 * Seed the isolated database with the app's own no-encrypt config row.
 *
 * Same shape src/app/lib/sqlite.js creates: the `data` table lives in
 * electerm_data.db, and `allowMultiInstance` is one of the
 * configNoEncryptFields from src/app/lib/user-config-controller.js.
 *
 * allowMultiInstance matters even on a throwaway profile: without it a launch
 * forwards to whatever electerm the developer already has running and quits,
 * so the spec never gets a window of its own.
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

// The entries every fresh home starts with, local and remote alike. They are
// what makes a brand new home usable by the suite:
//   - .bashrc is the marker resetSftpPath waits for to know the panel landed
//     home, and a non-empty listing is what its fallback needs;
//   - .bash_history is the marker the remote panel used to rely on, which only
//     appeared after an interactive bash login exited;
//   - Documents keeps the home looking like a normal login environment.
// Keep in sync with the reseed command in ./remote-home.js.
const HOME_SEED_FILES = ['.bashrc', '.profile', '.bash_logout', '.bash_history']

function seedHome (home) {
  mkdirSync(home, { recursive: true })
  for (const name of HOME_SEED_FILES) {
    const target = join(home, name)
    if (existsSync(target)) {
      continue
    }
    // a real skel file is better than an empty one: interactive bash sources it
    const skel = join('/etc/skel', name)
    if (existsSync(skel)) {
      copyFileSync(skel, target)
    } else {
      writeFileSync(target, '')
    }
  }
  mkdirSync(join(home, 'Documents'), { recursive: true })
  // The distro skel PS1 wraps itself in an xterm title escape, so every prompt
  // re-emits an OSC 0 title over the one a test injected. Local only: no spec
  // injects titles into a live remote session.
  appendFileSync(join(home, '.bashrc'), '\nPS1=\'\\u@\\h:\\w\\$ \'\n')
  if (process.platform === 'win32') {
    // Electron resolves these known folders relative to USERPROFILE
    mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true })
    mkdirSync(join(home, 'AppData', 'Local'), { recursive: true })
  }
}

module.exports = { seedIsolatedData, seedHome, HOME_SEED_FILES }
