const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { pipeline } = require('node:stream/promises')
const { bundleApp, runtime } = require('../../build/bin/bundle-app')

test('production bundles run outside the checkout without the development dependencies', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'electerm-bundle-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const src = resolve(__dirname, '../../app')
  fs.cpSync(src, dir, { recursive: true })
  await bundleApp(dir)
  // The staged manifest includes only runtime dependencies.
  assert.ok(runtime.includes('robotjs'))
  assert.ok(require('../../../package.json').dependencies.robotjs)
  for (const name of runtime) {
    const dest = join(dir, 'node_modules', name)
    fs.mkdirSync(resolve(dest, '..'), { recursive: true })
    fs.symlinkSync(resolve(__dirname, '../../../node_modules', name), dest, 'junction')
  }

  // A shared Express chunk, a bundled theme library and a lazy npm import.
  const widget = require(join(dir, 'widgets/widget-local-file-server'))
  assert.equal(widget.widgetInfo.type, 'instance')
  const { listItermThemes } = require(join(dir, 'lib/iterm-theme'))
  assert.ok((await listItermThemes()).length > 0)
  const { createProxyAgent } = require(join(dir, 'lib/proxy-agent'))
  assert.ok(createProxyAgent('socks://localhost:1080'))

  // The app and the updater depend on different major versions of tar.
  const tar = require(join(dir, 'lib/tar-stream'))
  const dest = join(dir, 'out')
  fs.mkdirSync(dest)
  await pipeline(tar.c({ cwd: dir }, ['app.js']), tar.x({ cwd: dest }))
  assert.deepEqual(fs.readFileSync(join(dest, 'app.js')), fs.readFileSync(join(dir, 'app.js')))

  for (const file of ['install.sh', 'install.ps1', 'launch.ps1']) {
    assert.ok(fs.existsSync(join(dir, 'lib', file)), file)
  }
  for (const file of ['create-app.js', 'create-window.js', 'single-instance.js', 'install-src.js']) {
    assert.deepEqual(fs.readFileSync(join(dir, 'lib', file)), fs.readFileSync(join(src, 'lib', file)))
  }
})
