const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const vm = require('node:vm')

const policy = readFileSync(require.resolve('../../app/lib/use-nedb'), 'utf8')

function useNedb (installSrc, node = '24.22.3') {
  const context = {
    module: {},
    process: { versions: { node } },
    require (name) {
      assert.equal(name, './install-src')
      return installSrc
    }
  }
  vm.runInNewContext(policy, context)
  return context.module.exports
}

test('all official Linux ARM64 formats keep NeDB on modern Electron', () => {
  for (const src of [
    'linux-arm64.tar.gz', 'linux-arm64.deb', 'linux-aarch64.rpm', 'linux-arm64.AppImage',
    'linux-arm64-legacy.tar.gz', 'linux-aarch64-legacy.rpm'
  ]) assert.equal(useNedb(src), true, src)
})

test('other packages keep their existing Node-based DB selection', () => {
  for (const src of ['linux-x86_64.rpm', 'linux-amd64.deb', 'mac-arm64.dmg', 'win-arm64-installer.exe']) {
    assert.equal(useNedb(src), false, src)
    assert.equal(useNedb(src, '16.17.1'), true, src)
  }
  assert.equal(useNedb('linux-armv7l.tar.gz', '16.17.1'), true)
})
