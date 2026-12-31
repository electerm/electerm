const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')

test('a sparse NeDB profile migrates recovered files on the first pass', {
  skip: Number(process.versions.node.split('.')[0]) < 22
}, async t => {
  const appPath = fs.mkdtempSync(path.join(os.tmpdir(), 'sparse-nedb-'))
  const dataPath = process.env.DATA_PATH
  process.env.DATA_PATH = appPath
  t.after(() => {
    if (dataPath === undefined) delete process.env.DATA_PATH
    else process.env.DATA_PATH = dataPath
  })
  const props = { appPath, defaultUserName: 'user', packInfo: { version: '8.0.0' } }
  const load = Module._load
  t.mock.method(Module, '_load', function (id, ...args) {
    if (id === '../common/app-props') return props
    if (id === '../common/log') return { info () {}, error () {}, warn () {} }
    return load.call(this, id, ...args)
  })
  const dir = path.join(appPath, 'users', props.defaultUserName)
  fs.mkdirSync(dir, { recursive: true })
  const version = { _id: 'version', value: props.packInfo.version }
  const bookmark = { _id: 'local', title: 'Recovered' }
  fs.writeFileSync(path.join(dir, 'electerm.data.nedb'), JSON.stringify(version) + '\n')
  // A compaction interrupted before rename leaves only the recovery file.
  fs.writeFileSync(path.join(dir, 'electerm.bookmarks.nedb~'), JSON.stringify(bookmark) + '\n')
  const { checkMigrate, migrate } = require('../../app/migrate/migrate-1-to-2')
  assert.equal(checkMigrate(), true)
  await migrate()
  const { dbAction, tables } = require('../../app/migrate/nedb-instance')
  await Promise.all(tables.map(table => dbAction(table, 'find', {})))
  assert.equal(checkMigrate(), false)
  const sqlite = require('../../app/lib/sqlite').createDb(appPath, props.defaultUserName)
  t.after(() => sqlite.close())
  assert.deepEqual(await sqlite.dbAction('bookmarks', 'findOne', { _id: 'local' }), bookmark)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'electerm.data.nedb.bak'), 'utf8')), version)
})
