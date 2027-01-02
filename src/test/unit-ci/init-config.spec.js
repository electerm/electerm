const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { initConfig } = require('../../build/bin/init-config')

test('install creates and refreshes the root ESLint and TypeScript configs', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-config-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const names = ['eslint.promises.json', 'tsconfig.client.json']
  function checkCopies () {
    for (const name of names) {
      const source = path.resolve(__dirname, '../../build/init', name)
      assert.deepEqual(fs.readFileSync(path.join(root, name)), fs.readFileSync(source), name)
    }
  }

  initConfig(root)
  checkCopies()
  for (const name of names) fs.writeFileSync(path.join(root, name), '{}')
  initConfig(root)
  checkCopies()
})
