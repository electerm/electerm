const { resolve, join } = require('path')
const { mkdtempSync } = require('fs')
const { tmpdir } = require('os')
const cwd = process.cwd()
const isLinux = process.platform === 'linux'

// On macOS Electron resolves userData from the real user's home even when
// $HOME points at a fixture. Isolate Chromium storage and the HTTP cache
// from the installed app. Set ELECTERM_E2E_USER_DATA when a spec needs the
// same profile across launches.
const userDataDir = process.env.ELECTERM_E2E_USER_DATA ||
  mkdtempSync(join(tmpdir(), 'electerm-e2e-'))

module.exports = {
  env: {
    ...process.env,
    NODE_TEST: 'yes',
    // Linux CI (e.g. GitHub ubuntu runners) restricts unprivileged user
    // namespaces, so Electron's sandbox can not initialize there
    ...(isLinux ? { ELECTRON_DISABLE_SANDBOX: '1' } : {})
  },
  args: [
    resolve(cwd, 'work/app'),
    '--disable-gpu',
    '--disable-dev-shm-usage',
    `--user-data-dir=${userDataDir}`,
    // required to launch Electron on Linux CI, harmless elsewhere
    ...(isLinux ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
    // Electron's sandbox can also fail to initialize on macOS when the tests
    // run from a restricted context ("sandbox initialization failed: Operation
    // not permitted", which takes the GPU process down with exit_code=6). That
    // is a property of the environment, not something CI has, so keep the
    // sandbox by default and let such an environment opt out explicitly.
    ...(process.env.ELECTERM_E2E_NO_SANDBOX ? ['--no-sandbox'] : [])
  ]
}
