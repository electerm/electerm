// electron-builder afterPack hook, also used on the final cross-built tree.
const fs = require('fs')
const path = require('path')
const { createHash } = require('crypto')
const childProcess = require('child_process')

function read (name) {
  return fs.readFileSync(path.join(__dirname, name), 'utf8').replaceAll('\r\n', '\n')
}

// Read the target's version requirements without running it on the build host.
// Native modules built on the runner can require a newer libc than Electron.
function minimumGlibc (dir, names) {
  const files = names.map(file => path.join(dir, file)).filter(file => fs.existsSync(file))
  if (!files.length) return
  const info = childProcess.execFileSync('readelf', ['--version-info', ...files], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' }
  })
  const versions = Array.from(info.matchAll(/Name: GLIBC_(\d+\.\d+)(?:\.\d+)?\s+Flags: none/g), m => m[1])
  return versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]
}

function prepareLinuxLauncher (dir, asset) {
  const match = /^electerm-(\d+\.\d+\.\d+)-linux-([a-z0-9_]+)(-legacy)?\.(tar\.gz|deb|rpm|AppImage)$/.exec(asset)
  if (!match) throw new Error('Unexpected Linux package name: ' + asset)
  const [, version, arch, legacy, format] = match
  const checkGlibc = !legacy && /^(x64|amd64|x86_64|arm64|aarch64|armv7l|loong64|loongarch64)$/.test(arch)
  if (!checkGlibc && format !== 'tar.gz') return
  let launcher = '#!/bin/sh\nset -eu\ndir=$(dirname "$(readlink -f "$0")")\n'
  if (checkGlibc) {
    const runtime = minimumGlibc(dir, ['electerm', 'libffmpeg.so'])
    if (!runtime) throw new Error('No glibc requirements found in ' + dir)
    const native = minimumGlibc(path.join(dir, 'resources/app.asar.unpacked/node_modules'), [
      'node-pty/build/Release/pty.node',
      '@serialport/bindings-cpp/build/Release/bindings.node'
    ])
    launcher += read('linux-check-glibc.sh')
      .replaceAll('@MIN_GLIBC@', runtime)
      .replaceAll('@NATIVE_GLIBC@', native || runtime)
      .replaceAll('@ARCH@', arch)
      .replaceAll('@VERSION@', version)
      .replaceAll('@LEGACY_ASSET@', `electerm-${version}-linux-${arch}-legacy.${format}`)
  }
  if (format === 'tar.gz') {
    const digest = createHash('sha256').update(fs.readFileSync(path.join(dir, 'chrome-sandbox'))).digest('hex')
    launcher += read('linux-tar-sandbox.sh')
      .replace('@INSTALL_SCRIPT@', () => read('linux-tar-install-sandbox.sh').trim())
      .replaceAll('@HELPER_SHA256@', digest)
      .replaceAll('@VARIANT@', arch + (legacy || ''))
  }
  launcher += 'exec "$dir/electerm-bin" "$@"\n'
  fs.renameSync(path.join(dir, 'electerm'), path.join(dir, 'electerm-bin'))
  fs.writeFileSync(path.join(dir, 'electerm'), launcher, { mode: 0o755, flag: 'wx' })
}

module.exports = function afterPack ({ appOutDir, packager }) {
  const src = require('../../../work/app/lib/install-src.js')
  prepareLinuxLauncher(appOutDir, 'electerm-' + packager.appInfo.version + '-' + src)
}

module.exports.prepareLinuxLauncher = prepareLinuxLauncher
if (require.main === module) prepareLinuxLauncher(process.argv[2], process.argv[3])
