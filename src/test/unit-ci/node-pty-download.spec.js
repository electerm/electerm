const { test } = require('node:test')
const assert = require('node:assert/strict')

test('every locale includes both parts of the local terminal notification', () => {
  for (const [id, { lang }] of Object.entries(require('@electerm/electerm-locales'))) {
    assert.ok(lang.localTerminalUnavailable?.trim(), id)
    assert.ok(lang.downloadCompatibleClient?.trim(), id)
  }
})

test('local terminal warnings open the matching electerm.org download tab', async () => {
  const { nodePtyDownload } = await import('../../client/common/node-pty-download.js')
  for (const [src, tab] of [
    ['linux-x64.tar.gz', 'linux-x86_64_legacy'],
    ['linux-amd64.deb', 'linux-x86_64_legacy'],
    ['linux-amd64.snap', 'linux-x86_64_legacy'],
    ['linux-x86_64.AppImage', 'linux-x86_64_legacy'],
    ['linux-x86_64.rpm', 'linux-x86_64_legacy'],
    ['linux-aarch64.rpm', 'linux-arm64_legacy'],
    ['linux-arm64.deb', 'linux-arm64_legacy'],
    ['linux-armv7l.tar.gz', 'linux-armv7_legacy'],
    ['linux-loong64.tar.gz', 'linux-loong64_legacy'],
    ['linux-loongarch64.deb', 'linux-loong64_legacy'],
    ['win-x64.tar.gz', 'windows-win7'],
    ['win-x64-installer.exe', 'windows-win7'],
    ['win-x64-portable.tar.gz', 'windows-win7'],
    ['win-x64-loose.tar.gz', 'windows-win7'],
    ['win-x64.appx', 'windows-win7'],
    ['mac10-x64.dmg', 'mac-old'],
    ['mac-x64.dmg', 'mac-intel'],
    ['mac-arm64.dmg', 'mac-arm64']
  ]) {
    assert.equal(nodePtyDownload(src), 'https://electerm.org/#' + tab, src)
  }
})

test('use the downloads section when there is no matching compatibility tab', async () => {
  const { nodePtyDownload } = await import('../../client/common/node-pty-download.js')
  for (const src of [
    'linux-x64-legacy.tar.gz', 'linux-riscv64.deb', 'linux-ppc64le.tar.gz',
    'win7.tar.gz', 'win-arm64-installer.exe',
    'npm', '', undefined
  ]) {
    assert.equal(nodePtyDownload(src), 'https://electerm.org/#downloads')
  }
})
