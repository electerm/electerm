const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const os = require('node:os')
const guard = require('../../app/widgets/require-guard')

test('the default widget root is resolved once without re-entering the require guard', t => {
  const dataPath = process.env.DATA_PATH
  delete process.env.DATA_PATH
  t.after(() => {
    if (dataPath !== undefined) process.env.DATA_PATH = dataPath
  })
  const appPath = path.join(os.tmpdir(), 'widget-guard-test')
  const load = Module._load
  let lookups = 0
  t.mock.method(Module, '_load', function (id, ...args) {
    if (id === '../common/app-props') {
      lookups++
      return { appPath }
    }
    return load.call(this, id, ...args)
  })
  guard.install()
  const fromWidget = Module.createRequire(path.join(appPath, 'electerm/widgets/example/main.js'))
  assert.throws(() => fromWidget('electron'), /widget example may not require 'electron'/)
  assert.equal(fromWidget('node:path'), path)
  assert.equal(lookups, 1)
})
