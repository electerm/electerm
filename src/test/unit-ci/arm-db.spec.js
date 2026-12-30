const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { stageArm64Nedb } = require('../../build/bin/prepare-linux-arm')

function stage (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-arm-db-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const subdir of ['common', 'lib', 'migrate']) fs.mkdirSync(path.join(dir, subdir))
  stageArm64Nedb(dir)
  return dir
}

test('ARM64 staging passes the profile and safeStorage functions to NeDB', t => {
  const dir = stage(t)
  fs.writeFileSync(path.join(dir, 'common/app-props.js'), "module.exports = { appPath: '/profile', defaultUserName: 'user' }")
  fs.writeFileSync(path.join(dir, 'lib/safe-storage.js'), 'exports.safeEncrypt = () => {}; exports.safeDecrypt = () => {}')
  fs.writeFileSync(path.join(dir, 'lib/nedb.js'), 'exports.createDb = (...args) => args')
  const { safeEncrypt, safeDecrypt } = require(path.join(dir, 'lib/safe-storage'))
  assert.deepEqual(require(path.join(dir, 'lib/db')), ['/profile', 'user', { enc: safeEncrypt, dec: safeDecrypt }])
})

test('ARM64 staging disables both SQLite migration IPC calls', async t => {
  const dir = stage(t)
  const { checkMigrate, migrate } = require(path.join(dir, 'migrate/migrate-1-to-2'))
  assert.equal(checkMigrate(), false)
  assert.equal(await migrate(), false)
})
