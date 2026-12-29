const { mkdirSync, mkdtempSync } = require('node:fs')
const { join } = require('node:path')

// The slot survives worker restarts (TEST_WORKER_INDEX does not). Only derive
// disposable paths from these bounded numbers, never from SSH credentials.
function workerFixture (env) {
  if (!env.E2E_WORKERS) {
    return { user: 'etest', port: '2222', dir: '/etc/electerm-sshd' }
  }
  const slot = env.TEST_PARALLEL_INDEX ?? '0'
  if (!/^[1-4]$/.test(env.E2E_WORKERS) || !/^[0-3]$/.test(slot) || Number(slot) >= Number(env.E2E_WORKERS)) {
    throw new Error('Invalid E2E_WORKERS or Playwright parallel index')
  }
  return { user: 'etest' + slot, port: String(2230 + Number(slot)), dir: '/etc/electerm-sshd-' + slot }
}

// Playwright reloads the config in each worker before loading any specs.
// Give Node helpers their own directories. launch-options.js then creates
// a fresh home, tmp, profile and database for each Electron test.
function workerEnvironment (env) {
  const slot = Number(env.TEST_PARALLEL_INDEX)
  const display = JSON.parse(env.E2E_DISPLAYS)[slot]
  if (!display) throw new Error(`Missing Xvfb display for E2E worker ${slot}`)
  const root = mkdtempSync(join(env.E2E_RUN_ROOT, 'worker-'))
  const home = join(root, 'home')
  // Specs nest another profile under TMPDIR. Chromium adds a scoped directory
  // and SingletonSocket below that, with only 107 path bytes on Linux. Use a
  // short sibling of the worker root, unique even when a worker is restarted.
  const tmp = join(env.E2E_RUN_ROOT, 't' + Number(env.TEST_WORKER_INDEX))
  const data = join(root, 'data')
  for (const dir of [home, tmp, data]) mkdirSync(dir)
  return {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    DATA_PATH: data,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    DISPLAY: display,
    E2E_SERVER_PORT: String(25000 + slot * 500)
  }
}

module.exports = { workerFixture, workerEnvironment }
