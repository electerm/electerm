const { mkdirSync, writeFileSync, copyFileSync, appendFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const defaultUserName = require('../../../app/common/default-user-name')
const { userConfigId } = require('../../../app/common/constants')

// Some specs insert a saved config before the first launch. Provide only the
// empty table they need. The single-instance lock is scoped to DATA_PATH.
function seedIsolatedData (dataPath) {
  const dbFolder = join(dataPath, 'users', defaultUserName)
  mkdirSync(dbFolder, { recursive: true })
  const db = new DatabaseSync(join(dbFolder, 'electerm_data.db'))
  try {
    db.exec('CREATE TABLE IF NOT EXISTS data (_id TEXT PRIMARY KEY, data TEXT)')
  } finally {
    db.close()
  }
}

// Playwright runs on modern Node even when the staged Electron 22 app
// reads NeDB. Seed the database the app will open on its first launch.
function seedStartupConfig (dataPath, config, theme) {
  const folder = join(dataPath, 'users', defaultUserName)
  const { devDependencies } = require(join(process.cwd(), 'work/app/package.json'))
  function insert (table, id, values) {
    if (parseInt(devDependencies.electron, 10) === 22) {
      appendFileSync(join(folder, `electerm.${table}.nedb`), JSON.stringify({ ...values, _id: id }) + '\n')
      return
    }
    const db = new DatabaseSync(join(folder, table === 'data' ? 'electerm_data.db' : 'electerm.db'))
    try {
      if (table === 'terminalThemes') db.exec('CREATE TABLE terminalThemes (_id TEXT PRIMARY KEY, data TEXT)')
      db.prepare(`INSERT INTO ${table} (_id, data) VALUES (?, ?)`).run(id, JSON.stringify(values))
    } finally {
      db.close()
    }
  }
  insert('data', userConfigId, config)
  if (theme) insert('terminalThemes', config.theme, theme)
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

module.exports = { seedIsolatedData, seedStartupConfig, seedHome, HOME_SEED_FILES }
