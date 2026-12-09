// downloadPackage must give up on a registry that accepts the connection
// but never answers, instead of leaving customRequire waiting forever.

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')

describe('npm downloadPackage timeout', () => {
  let server
  let folder
  let downloadPackage

  before(async () => {
    const sockets = new Set()
    server = http.createServer(() => {})
    server.on('connection', (s) => {
      sockets.add(s)
      s.on('close', () => sockets.delete(s))
    })
    server.destroySockets = () => sockets.forEach((s) => s.destroy())
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    process.env.NPM_REGISTRY = `http://127.0.0.1:${server.address().port}`
    process.env.NPM_TIMEOUT_MS = '300'
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-npm-timeout-'))
    ;({ downloadPackage } = require('../../../src/app/lib/npm'))
  })

  after(() => {
    server.destroySockets()
    server.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })

  it('rejects when the registry never responds', async () => {
    const started = Date.now()
    await assert.rejects(downloadPackage('some-package', folder), /timeout/i)
    assert.ok(Date.now() - started < 5000)
  })
})
