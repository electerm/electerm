// ARM64 build hosts need an explicit ARM hard-float compiler for ARMv7 modules.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { replaceJSON, reBuild } = require('./build-common')
const { devDependencies } = require('../../../package.json')

const root = path.resolve(__dirname, '../../..')
const app = path.join(root, 'work/app')
const nativeFiles = [
  'node_modules/node-pty/build/Release/pty.node',
  'node_modules/@serialport/bindings-cpp/build/Release/bindings.node'
]

function assertArm32 (file) {
  const fd = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(20)
    assert.strictEqual(fs.readSync(fd, header, 0, header.length, 0), header.length, file)
    assert(header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])), `not ELF: ${file}`)
    assert.strictEqual(header[4], 1, `not ELF32: ${file}`)
    assert.strictEqual(header[5], 1, `not little endian: ${file}`)
    assert.strictEqual(header.readUInt16LE(18), 40, `not ARM: ${file}`)
  } finally {
    fs.closeSync(fd)
  }
}

function prepareArmv7l () {
  const cc = 'arm-linux-gnueabihf-gcc'
  const cxx = 'arm-linux-gnueabihf-g++'
  const ar = 'arm-linux-gnueabihf-ar'
  const env = {
    ...process.env,
    CC: cc,
    CXX: cxx,
    AR: ar,
    CC_target: cc,
    CXX_target: cxx,
    AR_target: ar,
    npm_config_arch: 'arm',
    npm_config_target_arch: 'arm'
  }
  // The positional work/app argument was ignored by electron-rebuild.
  // Rebuild the staged app, then prevent electron-builder from replacing the
  // cross-compiled binaries with ones built by the ARM64 host compiler.
  for (const file of nativeFiles) {
    fs.rmSync(path.join(app, file), { force: true })
  }
  execFileSync(reBuild, ['--arch', 'arm', '--force', '--build-from-source', '--module-dir', app, '--version', devDependencies.electron], { env, stdio: 'inherit' })
  for (const file of nativeFiles) assertArm32(path.join(app, file))
  replaceJSON(data => {
    data.npmRebuild = false
    // On 32-bit Noble the time64-transition packages do not provide the old
    // names; keep the old alternatives for older Debian/Ubuntu releases.
    data.deb.depends = data.deb.depends.map(dep => ({
      'libgtk-3-0': 'libgtk-3-0t64 | libgtk-3-0',
      'libatspi2.0-0': 'libatspi2.0-0t64 | libatspi2.0-0'
    })[dep] || dep)
  })
}

let cache
function prepareArmAppImage () {
  if (cache) return
  // The pinned legacy electron-builder tool bundle's two ARM runtimes link
  // to the development symlink libz.so. Use the standard zlib SONAME instead.
  // Patch the verified runtime *before* app-builder appends the squashfs and
  // computes its update metadata; never edit a completed release artifact.
  const bundle = 'appimage-12.0.1'
  const checksum = '3el6RUh6XoYJCI/ZOApyb0LLU/gSxDntVZ46R6+JNEANzfSo7/TfrzCRp5KlDo35c24r3ZOP7nnw4RqHwkMRLw=='
  const nextCache = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-arm-appimage-'))
  const env = { ...process.env, ELECTRON_BUILDER_CACHE: nextCache }
  const tool = require('app-builder-bin').appBuilderPath
  const dir = execFileSync(tool, ['download-artifact', '--name', bundle, '--url', `https://github.com/electron-userland/electron-builder-binaries/releases/download/${bundle}/${bundle}.7z`, '--sha512', checksum], { env, encoding: 'utf8' }).trim()
  assert.strictEqual(path.resolve(dir), path.join(nextCache, 'appimage', bundle))
  for (const arch of ['arm64', 'armv7l']) {
    const runtime = path.join(dir, `runtime-${arch}`)
    const needed = () => execFileSync('patchelf', ['--print-needed', runtime], { encoding: 'utf8' }).trim().split(/\s+/)
    if (needed().includes('libz.so')) execFileSync('patchelf', ['--replace-needed', 'libz.so', 'libz.so.1', runtime])
    assert(needed().includes('libz.so.1') && !needed().includes('libz.so'), `invalid ${arch} zlib dependency`)
    const header = fs.readFileSync(runtime)
    assert(header.subarray(8, 11).equals(Buffer.from([0x41, 0x49, 2])), `not an AppImage runtime: ${arch}`)
    const end = header[4] === 2
      ? Number(header.readBigUInt64LE(40)) + header.readUInt16LE(58) * header.readUInt16LE(60)
      : header.readUInt32LE(32) + header.readUInt16LE(46) * header.readUInt16LE(48)
    assert.strictEqual(end, header.length, `invalid AppImage offset: ${arch}`)
  }
  cache = nextCache
  process.env.ELECTRON_BUILDER_CACHE = cache
}

module.exports = { prepareArmv7l, prepareArmAppImage, assertArm32, nativeFiles }
