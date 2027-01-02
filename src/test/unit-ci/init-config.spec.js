const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { initConfig } = require('../../build/bin/init-config')

function tempRoot (t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-config-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

test('install copies config templates and leaves the environment sample to createLocalEnv', t => {
  const root = tempRoot(t)
  initConfig(root)
  for (const name of ['eslint.promises.json', 'tsconfig.client.json', 'electron-builder.json']) {
    const source = path.resolve(__dirname, '../../build/init', name)
    assert.deepEqual(fs.readFileSync(path.join(root, name)), fs.readFileSync(source), name)
  }
  assert.equal(fs.existsSync(path.join(root, '.sample.env')), false)
})

test('reinstall discovers new files, preserves local edits and skips directories', t => {
  const root = tempRoot(t)
  const source = path.join(root, 'init')
  fs.mkdirSync(path.join(source, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(source, '.editorconfig'), 'initial')
  initConfig(root, source)
  const local = path.join(root, '.editorconfig')
  assert.equal(fs.readFileSync(local, 'utf8'), 'initial')

  fs.writeFileSync(local, 'custom')
  fs.writeFileSync(path.join(source, 'new-config.yaml'), 'enabled: true')
  initConfig(root, source)
  assert.equal(fs.readFileSync(local, 'utf8'), 'custom')
  assert.equal(fs.readFileSync(path.join(root, 'new-config.yaml'), 'utf8'), 'enabled: true')
  assert.equal(fs.existsSync(path.join(root, 'nested')), false)
})
