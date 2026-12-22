// downloadPackage must give up on a registry that accepts the connection but
// never answers (or stalls mid-tarball), instead of leaving customRequire
// waiting forever, and it must not leave a half-extracted package behind.

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const tar = require('tar')
const { downloadPackage } = require('../../../src/app/lib/npm')

// Short enough to keep the test fast, long enough to stay well above the
// rejects-within-5s assertions below.
const TIMEOUT_MS = 300
const TEST_TIMEOUT_MS = 10000

describe('npm downloadPackage timeout', () => {
  let server
  let folder
  let tarball
  let content

  before(async () => {
    // A real .tar.gz: half of it still gunzips, so the extractor waits for the
    // rest instead of failing on a bad header.
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-npm-src-'))
    fs.mkdirSync(path.join(src, 'package'))
    content = crypto.randomBytes(256 * 1024)
    fs.writeFileSync(path.join(src, 'package', 'index.js'), content)
    const tgz = path.join(src, 'package.tgz')
    await tar.create({ gzip: true, file: tgz, cwd: src }, ['package'])
    tarball = fs.readFileSync(tgz)
    fs.rmSync(src, { recursive: true, force: true })

    server = http.createServer((req, res) => {
      if (req.url === '/dead-package/latest') {
        return // accept the connection and never answer
      }
      if (req.url === '/stall-package/latest' || req.url === '/ok-package/latest') {
        const name = req.url.split('/')[1]
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          name,
          dependencies: {},
          dist: {
            tarball: `http://127.0.0.1:${server.address().port}/${name}.tgz`
          }
        }))
        return
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(tarball.length)
      })
      if (req.url === '/ok-package.tgz') return res.end(tarball)
      // headers plus half the tarball, then silence
      res.write(tarball.subarray(0, Math.floor(tarball.length / 2)))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    process.env.NPM_REGISTRY = `http://127.0.0.1:${server.address().port}`
    process.env.NPM_TIMEOUT_MS = String(TIMEOUT_MS)
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-npm-timeout-'))
  })

  after(() => {
    server.closeAllConnections()
    server.close()
    fs.rmSync(folder, { recursive: true, force: true })
    delete process.env.NPM_REGISTRY
    delete process.env.NPM_TIMEOUT_MS
  })

  it('finishes writing a complete package and strips the wrapper directory', async () => {
    const installed = await downloadPackage('ok-package', folder)
    assert.deepEqual(fs.readFileSync(path.join(installed, 'index.js')), content)
  })

  it('gives up on a registry that never answers', { timeout: TEST_TIMEOUT_MS }, async () => {
    const started = Date.now()
    await assert.rejects(downloadPackage('dead-package', folder), /timeout/i)
    assert.ok(Date.now() - started < 5000)
  })

  it('gives up on a tarball that stalls and drops the partial package', { timeout: TEST_TIMEOUT_MS }, async () => {
    const started = Date.now()
    await assert.rejects(downloadPackage('stall-package', folder), /stall-package/)
    assert.ok(Date.now() - started < 5000)
    assert.equal(
      fs.existsSync(path.join(folder, 'node_modules', 'stall-package')),
      false,
      'a half-extracted package would be treated as installed by the next call'
    )
  })
})
