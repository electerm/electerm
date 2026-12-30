// Run each phase with ELECTRON_RUN_AS_NODE in a separate packaged process.
// Use the shipped ASAR, including the install source, DB loader and upgrades.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { dirname, join } = require('node:path')
const Module = require('node:module')
const [phase, root] = process.argv.slice(2)
assert.ok(['seed', 'upgrade', 'reopen'].includes(phase))
assert.equal(process.arch, 'arm64')
assert.equal(process.platform, 'linux')
assert.ok(root)
process.env.DATA_PATH = join(root, 'test-profile')
if (phase === 'seed') fs.mkdirSync(process.env.DATA_PATH)
else assert.ok(fs.existsSync(process.env.DATA_PATH))

// Node mode has no Electron app or OS keyring. Keep the real safe-storage
// wrapper and its on-disk format, using a reversible test double underneath.
const app = join(dirname(process.execPath), 'resources', 'app.asar')
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') {
    return {
      app: { getPath: () => root },
      safeStorage: {
        encryptString: s => Buffer.from('test:' + s),
        decryptString: b => {
          assert.equal(b.toString().slice(0, 5), 'test:')
          return b.toString().slice(5)
        }
      }
    }
  }
  return load.call(this, name, ...args)
}
require.cache[require.resolve(join(app, 'common/log'))] = { loaded: true, exports: console }
const { defaultUserName, packInfo } = require(join(app, 'common/app-props'))
const { dbAction, tables } = require(join(app, 'lib/db'))
const dir = join(process.env.DATA_PATH, 'users', defaultUserName)
const oldVersion = '7.0.6'
const find = (table, _id) => dbAction(table, 'findOne', { _id })
const added = { _id: 'after', title: 'New connection', host: 'new.example.org' }

async function run () {
  console.log(phase, packInfo.version, 'Electron', process.versions.electron)
  if (phase === 'seed') {
    assert.equal(packInfo.version, oldVersion)
    await dbAction('data', 'insert', { _id: 'version', value: oldVersion })
    const rows = {}
    for (const table of tables) {
      const row = { _id: table === 'data' ? 'userConfig' : 'before', title: '麒麟 ' + table, nested: [1, false, { key: 'value' }] }
      if (table === 'bookmarks') Object.assign(row, { host: 'old.example.org', password: 'fixture-password' })
      await dbAction(table, 'insert', row)
      rows[table] = row
    }
    assert.equal(Object.keys(rows).length, 17)
    await dbAction('data', 'insert', { _id: 'bookmarks:order', value: ['before'] })
    await dbAction('quickCommands', 'insert', [{ _id: 42, command: 'one' }, { _id: '42', command: 'two' }])
    fs.writeFileSync(join(root, 'expected.json'), JSON.stringify(rows))
  } else {
    assert.ok(parseInt(packInfo.version, 10) >= 8)
    // Check the packaged binaries on both page sizes, without a serial device or X server.
    for (const binding of [
      'node-pty/build/Release/pty.node',
      '@serialport/bindings-cpp/build/Release/bindings.node',
      'robotjs/prebuilds/linux-arm64/node.napi.glibc.node'
    ]) require(join(app + '.unpacked', 'node_modules', binding))
    const { checkMigrate, migrate } = require(join(app, 'migrate/migrate-1-to-2'))
    assert.equal(checkMigrate(), false)
    assert.equal(await migrate(), false)
    const { checkDbUpgrade, doUpgrade, ensureDbInit } = require(join(app, 'upgrade'))
    if (await checkDbUpgrade()) await doUpgrade()
    const { createLoadInitData } = require(join(app, 'lib/init-data'))
    const loadInitData = createLoadInitData(dbAction, tables, ensureDbInit)
    const { bookmarks } = (await loadInitData(['bookmarks'])).tables
    assert.deepEqual(bookmarks.order, ['before'])
    assert.equal(bookmarks.rows.find(b => b._id === 'before').password, 'fixture-password')
    if (phase === 'upgrade') {
      await dbAction('bookmarks', 'insert', added)
      await dbAction('addressBookmarksLocal', 'insert', { _id: 'local', path: '/tmp' })
    }
    assert.equal((await find('addressBookmarksLocal', 'local')).path, '/tmp')
    assert.deepEqual(await find('bookmarks', added._id), added)
  }
  const rows = JSON.parse(fs.readFileSync(join(root, 'expected.json')))
  for (const [table, row] of Object.entries(rows)) {
    assert.deepEqual(await find(table, row._id), row, table)
    assert.ok(fs.existsSync(join(dir, `electerm.${table}.nedb`)), table)
  }
  assert.equal((await find('quickCommands', 42)).command, 'one')
  assert.equal((await find('quickCommands', '42')).command, 'two')
  assert.equal((await find('data', 'version')).value, packInfo.version)
  const raw = fs.readFileSync(join(dir, 'electerm.bookmarks.nedb'), 'utf8')
  assert.match(raw, /enc:v2:safe:/)
  assert.ok(!raw.includes('fixture-password'))
  assert.deepEqual(fs.readdirSync(dir).filter(f => /\.(db|bak|sqlite)(-|$)/.test(f)), [])
  console.log(phase, 'verified', Object.keys(rows).length, 'NeDB tables')
}

run().catch(e => {
  console.error(e)
  process.exitCode = 1
})
