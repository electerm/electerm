const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { finished } = require('node:stream/promises')
const { it } = require('node:test')
const vm = require('node:vm')
const asar = require('@electron/asar')
const pug = require('pug')
const disableUpgradeCheck = require('../../build/copr/disable-upgrade-check')

const entry = 'assets/index.html'
const native = 'native-module.node'

async function fixture (t, html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copr-upgrade-check-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const source = path.join(dir, 'app')
  const archive = path.join(dir, 'app.asar')
  fs.mkdirSync(path.join(source, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(source, entry), html)
  fs.writeFileSync(path.join(source, 'empty'), '')
  fs.writeFileSync(path.join(source, 'executable'), 'echo test', { mode: 0o755 })
  fs.writeFileSync(path.join(source, native), 'native fixture')
  if (process.platform !== 'win32') fs.symlinkSync('executable', path.join(source, 'link'))
  await finished(await asar.createPackageWithOptions(source, archive, { unpack: '*.node' }))
  return archive
}

function rendererConfig (html) {
  const window = {}
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { window })
  return window.et
}

it('sets the Copr renderer flag without changing other archive entries', async t => {
  const html = pug.renderFile(path.resolve(__dirname, '../../client/views/index.pug'), {
    isDev: false,
    version: '6.2.8',
    preloadChunks: [],
    styles: [],
    _global: { version: '6.2.8', other: true }
  })
  const archive = await fixture(t, html)
  const before = asar.extractFile(archive, entry).toString('utf8')
  assert.equal(rendererConfig(before).disableUpgradeCheck, undefined)
  const nativeBefore = asar.extractFile(archive, native)
  await disableUpgradeCheck(archive)
  const after = asar.extractFile(archive, entry).toString('utf8')
  const config = rendererConfig(after)
  assert.equal(config.disableUpgradeCheck, true)
  assert.equal(config.version, '6.2.8')
  assert.equal(config.other, true)
  assert.equal(after.replace('\nwindow.et.disableUpgradeCheck = true', ''), before)
  assert.equal(asar.statFile(archive, native).unpacked, true)
  assert.deepEqual(asar.extractFile(archive, native), nativeBefore)
  assert.equal(asar.extractFile(archive, 'empty').length, 0)
  assert.equal(asar.extractFile(archive, 'executable').toString(), 'echo test')
  if (process.platform !== 'win32') {
    assert.equal(asar.statFile(archive, 'executable').executable, true)
    assert.equal(asar.statFile(archive, 'link', false).link, 'executable')
  }
})

it('fails when the renderer bootstrap is missing or ambiguous', async t => {
  for (const bootstrap of ['', '<script>window.et = {}</script><script>window.et = {}</script>']) {
    const archive = await fixture(t, bootstrap)
    const before = fs.readFileSync(archive)
    await assert.rejects(disableUpgradeCheck(archive), /Expected one window.et bootstrap/)
    assert.deepEqual(fs.readFileSync(archive), before)
  }
})
