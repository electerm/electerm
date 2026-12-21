const { test } = require('node:test')
const assert = require('node:assert/strict')

test('local terminal warnings link to the matching compatibility package for this release', async () => {
  const { nodePtyDownload } = await import('../../client/common/node-pty-download.js')
  for (const [src, expected] of [
    ['linux-x64.tar.gz', 'linux-x64-legacy.tar.gz'],
    ['linux-amd64.deb', 'linux-amd64-legacy.deb'],
    ['linux-x86_64.AppImage', 'linux-x86_64-legacy.AppImage'],
    ['linux-aarch64.rpm', 'linux-aarch64-legacy.rpm'],
    ['linux-arm64.deb', 'linux-arm64-legacy.deb'],
    ['linux-armv7l.tar.gz', 'linux-armv7l-legacy.tar.gz'],
    ['linux-loongarch64.deb', 'linux-loongarch64-legacy.deb'],
    ['win-x64.tar.gz', 'win7.tar.gz'],
    ['win-x64-installer.exe', 'win7.tar.gz'],
    ['win-x64-portable.tar.gz', 'win7.tar.gz'],
    ['win-x64-loose.tar.gz', 'win7.tar.gz'],
    ['mac-x64.dmg', 'mac10-x64.dmg']
  ]) {
    const { file, url } = nodePtyDownload(src, '1.2.3', 'en_us')
    assert.equal(file, 'electerm-1.2.3-' + expected)
    assert.equal(url, 'https://github.com/electerm/electerm/releases/download/v1.2.3/' + file)
  }
  assert.match(nodePtyDownload('linux-amd64.deb', '1.2.3', 'zh_cn').hint, /旧的 glibc/)
  assert.match(nodePtyDownload('linux-loong64.tar.gz', '1.2.3', 'en_us').hint, /old-world ABI/)
})

test('avoid recommending a duplicate or incompatible package', async () => {
  const { nodePtyDownload } = await import('../../client/common/node-pty-download.js')
  for (const src of [
    'linux-x64-legacy.tar.gz', 'linux-riscv64.deb', 'linux-ppc64le.tar.gz',
    'linux-amd64.snap', 'win7.tar.gz', 'win-arm64-installer.exe',
    'mac10-x64.dmg', 'mac-arm64.dmg', 'npm', ''
  ]) {
    const { file, url } = nodePtyDownload(src, '1.2.3', 'en_us')
    assert.equal(file, undefined)
    assert.equal(url, 'https://electerm.org/#downloads')
  }
  assert.equal(nodePtyDownload('mac-x64.dmg', 'dev', 'en_us').file, undefined)
})
