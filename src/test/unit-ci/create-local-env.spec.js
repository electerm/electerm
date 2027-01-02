const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parse } = require('dotenv')
const { createLocalEnv } = require('../../build/bin/create-local-env')

test('install initializes .env from the sample and preserves local edits', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm #test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, '.env')
  const sample = fs.readFileSync(path.resolve(__dirname, '../../build/init/.sample.env'))
  createLocalEnv(root)
  const content = fs.readFileSync(file, 'utf8')
  assert.strictEqual(content.match(/^DATA_PATH=/gm).length, 1)
  assert.deepEqual(parse(content), {
    ...parse(sample),
    DATA_PATH: path.join(root, 'data').split(path.sep).join('/')
  })

  fs.writeFileSync(file, 'DATA_PATH=custom\n')
  createLocalEnv(root)
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'DATA_PATH=custom\n')
})
