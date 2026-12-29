const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const express = require('express')
const mountAssets = require('../../app/lib/file-server')

test('only fingerprinted renderer assets can be reused across same-version builds', async t => {
  const assets = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-renderer-'))
  t.after(() => fs.rm(assets, { recursive: true, force: true }))
  const mutable = [
    'index.html', 'js/basic-6.0.6.js', 'js/electerm-6.0.6.js', 'js/worker-6.0.6.js',
    'css/style-6.0.6.css', 'images/electerm.png', 'assets/config.json'
  ]
  const immutable = [
    'chunk/text-editor-6.0.6-3acdcf00.js', 'assets/rdp_client_bg-Cus49fJ-.wasm',
    'assets/electerm-C5TEFlnP.css'
  ]
  for (const file of [...mutable, ...immutable]) {
    await fs.mkdir(path.dirname(path.join(assets, file)), { recursive: true })
    await fs.writeFile(path.join(assets, file), file)
  }
  const app = express()
  mountAssets(app, assets)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`

  const tempCss = await fetch(origin + '/css/_temp_theme.css')
  assert.equal(tempCss.status, 200)
  assert.match(tempCss.headers.get('content-type'), /^text\/css/)
  assert.equal(tempCss.headers.get('cache-control'), 'no-store')
  assert.equal(await tempCss.text(), '')
  for (const file of [...mutable, ...immutable]) {
    const url = file === 'index.html' ? '/index.html?v=6.0.6' : '/' + file
    const res = await fetch(origin + url)
    assert.equal(res.status, 200, url)
    assert.equal(await res.text(), file)
    assert.equal(res.headers.get('cache-control'), immutable.includes(file)
      ? 'public, max-age=31536000, immutable'
      : 'no-store', file)
  }
})
