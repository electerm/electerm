/**
 * The one place that decides what an e2e Electron launch is isolated from.
 *
 * `--user-data-dir` only redirects Chromium's profile. electerm keeps its
 * config, bookmarks, connection history, widgets and storage key somewhere
 * else entirely: src/app/lib/sqlite.js, src/app/lib/nedb.js and
 * src/app/lib/storage-key.js all resolve
 * `process.env.DATA_PATH || resolve(app.getPath('appData'), 'electerm')`, and
 * `app.getPath('appData')` ignores --user-data-dir. A launch that only sets the
 * profile flag therefore reads and writes the real data dir -- which is how a
 * spec that clears the bookmarks table (0991.import-cancel-fix) or the command
 * history (021.cmd-history) used to wreck the next spec's starting state, and
 * the developer's own profile on a local run.
 *
 * So every launch gets a root of its own holding home/, data/, profile/ and
 * tmp/, wired into HOME, USERPROFILE, XDG_*, DATA_PATH and TMPDIR/TEMP/TMP.
 * Nothing is shared between tests and nothing touches the real user profile.
 */
const { resolve, join } = require('node:path')
const { mkdtempSync, mkdirSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { test } = require('@playwright/test')
const { seedIsolatedData, seedHome } = require('./isolated-data')

const cwd = process.cwd()
const isLinux = process.platform === 'linux'
const ROOT_PREFIX = 'electerm-e2e-'

// The backend child env is assembled by src/app/server/child-process.js and
// session-process.js with Object.assign(defaults, cleanEnv), so a value
// inherited from the parent beats the port/token they picked.
const INHERITED_INSTANCE_ENV_KEYS = require('../../common/inherited-instance-env')

/**
 * All roots of one run live under a single directory so whoever owns the run can
 * remove them in one piece: global-teardown for an e2e run, run-unit-ci.js for a
 * unit-ci spec file. globalSetup exports E2E_RUN_ROOT and Playwright workers
 * inherit it, so no run ever has to guess which base is its own. Without either
 * variable (a plain node process) roots go straight to the OS temp dir.
 */
function baseDir () {
  const base = process.env.E2E_RUN_ROOT || process.env.UNIT_CI_ROOT
  return base && existsSync(base) ? base : tmpdir()
}

function createLaunchRoot () {
  const root = mkdtempSync(join(baseDir(), ROOT_PREFIX))
  return {
    root,
    home: join(root, 'home'),
    data: join(root, 'data'),
    profile: join(root, 'profile'),
    tmp: join(root, 'tmp')
  }
}

const testRoots = new Map()

/**
 * The root of the currently running test, created once and reused by every
 * launch inside it. Specs that relaunch to prove persistence (restore-session,
 * window-placement, cmd-history, ...) need exactly this: one root per test, not
 * one per launch. Outside a test there is no test identity, so a worker process
 * gets one root of its own.
 */
function currentTestRoot () {
  let key
  try {
    // unique per test and per retry, and stable across reads inside it
    key = test.info().outputPath()
  } catch {
    key = `worker:${process.pid}`
  }
  if (!testRoots.has(key)) {
    testRoots.set(key, createLaunchRoot())
  }
  return testRoots.get(key)
}

function buildLaunchOptions ({ root, gpu = false } = {}) {
  const entry = root
    ? {
        root,
        home: join(root, 'home'),
        data: join(root, 'data'),
        profile: join(root, 'profile'),
        tmp: join(root, 'tmp')
      }
    : createLaunchRoot()
  // Chromium puts a Unix socket below TMPDIR. Playwright output paths and
  // nested fixture roots can exceed Linux's 107-byte pathname limit. Keep
  // the caller's profile and data, but give this launch its own short tmp
  // under the run root so global teardown still removes it.
  if (isLinux && process.env.E2E_RUN_ROOT &&
      Buffer.byteLength(join(entry.tmp, 'scoped_dirXXXXXX', 'SingletonSocket')) >= 108) {
    entry.tmp = mkdtempSync(join(process.env.E2E_RUN_ROOT, 'tmp-'))
  }
  mkdirSync(entry.profile, { recursive: true })
  mkdirSync(entry.tmp, { recursive: true })
  seedHome(entry.home)
  seedIsolatedData(entry.data)

  const env = {
    ...process.env,
    NODE_TEST: 'yes',
    HOME: entry.home,
    USERPROFILE: entry.home,
    DATA_PATH: entry.data,
    TMPDIR: entry.tmp,
    TEMP: entry.tmp,
    TMP: entry.tmp,
    XDG_CONFIG_HOME: join(entry.home, '.config'),
    XDG_CACHE_HOME: join(entry.home, '.cache'),
    XDG_DATA_HOME: join(entry.home, '.local', 'share'),
    // Linux CI restricts unprivileged user namespaces, so Electron's sandbox
    // can not initialize there
    ...(isLinux ? { ELECTRON_DISABLE_SANDBOX: '1' } : {})
  }
  for (const key of INHERITED_INSTANCE_ENV_KEYS) {
    delete env[key]
  }

  const args = [
    resolve(cwd, 'work/app'),
    // the WebGL lifecycle spec needs a real GPU context, everything else does not
    ...(gpu ? [] : ['--disable-gpu']),
    '--disable-dev-shm-usage',
    // Secondary launches use spawn() directly, bypassing Playwright's loader.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain', '--password-store=basic'] : []),
    `--user-data-dir=${entry.profile}`,
    ...(isLinux ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
    // macOS can also fail sandbox init from a restricted context; that is a
    // property of the environment, so keep the sandbox unless told otherwise
    ...(process.env.ELECTERM_E2E_NO_SANDBOX ? ['--no-sandbox'] : [])
  ]
  return { env, args }
}

const builtOptions = new Map()

/**
 * Launch options for the current test's root. Cached per root and GPU mode so
 * reading `.env` and `.args` repeatedly does not re-seed the database, and so
 * the GPU-enabled variant differs from the default one by --disable-gpu alone.
 */
function currentTestOptions ({ gpu = false } = {}) {
  const entry = currentTestRoot()
  const key = `${entry.root}:${gpu}`
  if (!builtOptions.has(key)) {
    builtOptions.set(key, buildLaunchOptions({ root: entry.root, gpu }))
  }
  return builtOptions.get(key)
}

module.exports = {
  ROOT_PREFIX,
  INHERITED_INSTANCE_ENV_KEYS,
  baseDir,
  createLaunchRoot,
  currentTestRoot,
  currentTestOptions,
  buildLaunchOptions
}
