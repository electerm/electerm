/**
 * The isolation contract every other spec depends on, checked without paying
 * for an Electron launch: two tests in one file must not share a home, a data
 * dir or a Chromium profile, and each must start usable.
 *
 * If this breaks, specs silently go back to reading and wrecking each other's
 * state (and the developer's real electerm profile), which is exactly what the
 * per-test roots exist to prevent.
 */
const { test, expect } = require('@playwright/test')
const { existsSync } = require('node:fs')
const { join, dirname } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const appOptions = require('./common/app-options')
const inheritedInstanceEnvKeys = require('../common/inherited-instance-env')
const { userNoEncryptConfigId } = require('../../app/common/constants')
const defaultUserName = require('../../app/common/default-user-name')

const seen = []

function checkRoot () {
  const { env, args } = appOptions
  const profileFlags = args.filter(a => a.startsWith('--user-data-dir='))
  expect(profileFlags.length).toBe(1)
  const profile = profileFlags[0].slice('--user-data-dir='.length)
  const root = dirname(profile)

  // one tree, not three unrelated temp dirs
  expect(env.DATA_PATH).toBe(join(root, 'data'))
  expect(env.HOME).toBe(join(root, 'home'))
  expect(env.USERPROFILE).toBe(join(root, 'home'))
  expect(env.TMPDIR).toBe(join(root, 'tmp'))
  expect(env.TEMP).toBe(env.TMPDIR)
  expect(env.TMP).toBe(env.TMPDIR)
  expect(env.NODE_TEST).toBe('yes')

  if (process.env.E2E_WORKERS) {
    const slot = test.info().parallelIndex
    const displays = JSON.parse(process.env.E2E_DISPLAYS)
    expect(new Set(displays).size).toBe(displays.length)
    expect(env.DISPLAY).toBe(displays[slot])
    expect(env.TEST_USER).toBe('etest' + slot)
    expect(env.TEST_PORT).toBe(String(2230 + slot))
    expect(env.E2E_SERVER_PORT).toBe(String(25000 + slot * 500))
    expect(env.HOME).not.toBe(process.env.HOME)
    expect(env.TMPDIR).not.toBe(process.env.TMPDIR)
    expect(env.DATA_PATH).not.toBe(process.env.DATA_PATH)
    // Model a long spec-owned root followed by Chromium's Linux socket.
    const socket = join(process.env.TMPDIR, 'electerm-settings-tab-switch-XXXXXX', 'tmp', 'scoped_dirXXXXXX', 'SingletonSocket')
    expect(Buffer.byteLength(socket)).toBeLessThan(108)
  }

  // nothing shared with another test, and nothing in the repo or the real home
  for (const prev of seen) {
    expect(root).not.toBe(prev)
  }
  seen.push(root)

  // usable on arrival: the SFTP helpers wait for .bashrc to know the panel is
  // home, and without allowMultiInstance a launch forwards to whatever
  // electerm the developer already has running instead of opening a window
  expect(existsSync(join(env.HOME, '.bashrc'))).toBe(true)
  const db = new DatabaseSync(join(env.DATA_PATH, 'users', defaultUserName, 'electerm_data.db'))
  try {
    const row = db.prepare('SELECT data FROM data WHERE _id = ?').get(userNoEncryptConfigId)
    expect(JSON.parse(row.data).allowMultiInstance).toBe(true)
  } finally {
    db.close()
  }

  // an electerm terminal exports these; inheriting them hijacks the launch
  for (const key of inheritedInstanceEnvKeys) {
    expect(Object.prototype.hasOwnProperty.call(env, key)).toBe(false)
  }
  return root
}

test.describe('launch isolation', () => {
  test('the first test gets a fresh seeded root', () => {
    checkRoot()
  })

  test('the second test gets a different root', () => {
    checkRoot()
  })
})
