const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildApp } = require('../../build/bin/build-app')

test('the app build folds eager helpers and preserves deferred loads and shared exports', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-build-app-'))
  try {
    await checkBundledImports(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

async function checkBundledImports (dir) {
  const source = path.join(dir, 'source')
  const output = path.join(dir, 'app')
  const lib = path.join(source, 'lib')
  fs.mkdirSync(lib, { recursive: true })
  fs.writeFileSync(path.join(lib, 'ipc.js'), `
    const ai = require('./ai')
    const shared = require('./shortcut')
    module.exports = { ai, shared, load: () => require('./font-list'), later: () => import('./menu.js') }
  `)
  fs.writeFileSync(path.join(lib, 'ai.js'), 'module.exports = __dirname')
  fs.writeFileSync(path.join(lib, 'shortcut.js'), 'module.exports = {}')
  fs.writeFileSync(path.join(lib, 'other.js'), "module.exports = require('./shortcut')")
  fs.writeFileSync(path.join(lib, 'font-list.js'), 'module.exports = 42')

  fs.writeFileSync(path.join(lib, 'menu.js'), 'module.exports = 7')
  await buildApp(source, output)
  const file = name => path.join(output, 'lib', name + '.js')
  assert.equal(fs.existsSync(file('ai')), false)
  const map = JSON.parse(fs.readFileSync(file('ipc') + '.map'))
  assert.ok(map.sources.some(s => s.endsWith('/ai.js')))
  assert.ok(!map.sources.some(s => s.endsWith('/font-list.js')))
  const ipc = require(file('ipc'))
  assert.equal(ipc.ai, fs.realpathSync(path.dirname(file('ipc'))))
  assert.equal(ipc.shared, require(file('other')))
  const deferred = require.resolve(file('font-list'))
  assert.equal(require.cache[deferred], undefined)
  assert.equal(ipc.load(), 42)
  assert.ok(require.cache[deferred])
  const menu = require.resolve(file('menu'))
  assert.equal(require.cache[menu], undefined)
  assert.equal((await ipc.later()).default, 7)

  // Moving an eager import behind a callback must restore its individual file
  // and drop the old bundle's source map, even on an incremental build.
  fs.writeFileSync(path.join(lib, 'ipc.js'), "module.exports = () => require('./ai')")
  await buildApp(source, output)
  assert.ok(fs.existsSync(file('ai')))
  assert.equal(fs.existsSync(file('ipc') + '.map'), false)
}
