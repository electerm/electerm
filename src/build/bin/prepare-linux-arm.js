// ARM64 build hosts need an explicit ARM hard-float compiler for ARMv7 modules.
const assert = require('assert')
const fs = require('fs')
const { createHash } = require('crypto')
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

// The official 7.x ARM64 packages stored their data in NeDB. Replace only
// the staged entry points, independent of the bundled Node version.
function stageArm64Nedb (dir) {
  fs.writeFileSync(path.join(dir, 'lib/db.js'), `const { appPath, defaultUserName } = require('../common/app-props')
const { safeEncrypt, safeDecrypt } = require('./safe-storage')
const { createDb } = require('./nedb')
module.exports = createDb(appPath, defaultUserName, { enc: safeEncrypt, dec: safeDecrypt })
`)

  // Startup checks for NeDB files separately from the DB loader. Disable
  // both migration IPC calls so they cannot rename active files to .bak.
  fs.writeFileSync(path.join(dir, 'migrate/migrate-1-to-2.js'), `exports.checkMigrate = () => false
exports.migrate = async () => false
`)
}

// Rebuilding on the Ubuntu runner links against a newer glibc than Kylin
// V10 provides. Stage the N-API binaries in the paths used by the loaders.
function prepareArm64 () {
  stageArm64Nedb(app)
  const prebuilds = [
    ['node_modules/node-pty/prebuilds/linux-arm64/pty.node', nativeFiles[0]],
    ['node_modules/@serialport/bindings-cpp/prebuilds/linux-arm64/@serialport+bindings-cpp.armv8.glibc.node', nativeFiles[1]],
    ['../robotjs-linux-arm64.node', 'node_modules/robotjs/prebuilds/linux-arm64/node.napi.glibc.node']
  ]
  for (const [source, target] of prebuilds) {
    const dest = path.join(app, target)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.resolve(app, source), dest)
  }
  replaceJSON(data => {
    data.npmRebuild = false
    // Same static ARM64 runtime as prepareArmAppImage, with native host tools.
    data.toolsets = { ...data.toolsets, appimage: '1.0.3' }
  })
}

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
    // RPM distributions use armv7hl for this hard-float ARM binary, not armv7l.
    // FPM receives these arguments after electron-builder's default architecture.
    data.rpm = {
      ...data.rpm,
      fpm: [...(data.rpm?.fpm || []), '--architecture', 'armv7hl']
    }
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
  // The pinned legacy tool bundle links its ARM runtimes to the development
  // symlink libz.so. Use official static type-2 runtimes instead (the same
  // upstream release used by newer electron-builder toolsets). Replace them
  // before app-builder creates squashfs and computes update metadata.
  const bundle = 'appimage-12.0.1'
  const checksum = '3el6RUh6XoYJCI/ZOApyb0LLU/gSxDntVZ46R6+JNEANzfSo7/TfrzCRp5KlDo35c24r3ZOP7nnw4RqHwkMRLw=='
  const nextCache = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-arm-appimage-'))
  const sevenZip = require('7zip-bin').path7za
  fs.chmodSync(sevenZip, 0o755)
  const env = { ...process.env, ELECTRON_BUILDER_CACHE: nextCache, SZA_PATH: sevenZip }
  const tool = require('app-builder-bin').appBuilderPath
  const dir = execFileSync(tool, ['download-artifact', '--name', bundle, '--url', `https://github.com/electron-userland/electron-builder-binaries/releases/download/${bundle}/${bundle}.7z`, '--sha512', checksum], { env, encoding: 'utf8' }).trim()
  assert.strictEqual(path.resolve(dir), path.join(nextCache, 'appimage', bundle))
  const runtimes = {
    arm64: ['aarch64', '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444'],
    armv7l: ['armhf', 'e9060d37577b8a29914ec12d8740add24e19ff29012fb1fa0f60daf62db0688d']
  }
  for (const [arch, [upstream, digest]] of Object.entries(runtimes)) {
    const runtime = path.join(dir, `runtime-${arch}`)
    const download = path.join(nextCache, `runtime-${upstream}`)
    execFileSync('curl', ['-fLsS', '--retry', '3', '--connect-timeout', '20', `https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-${upstream}`, '-o', download])
    assert.strictEqual(createHash('sha256').update(fs.readFileSync(download)).digest('hex'), digest, `runtime checksum mismatch: ${arch}`)
    fs.copyFileSync(download, runtime)
    fs.chmodSync(runtime, 0o755)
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

function assertArmv7Rpm (src) {
  const dist = path.join(root, 'dist')
  const files = fs.readdirSync(dist).filter(file => file.endsWith(src))
  assert.strictEqual(files.length, 1, `expected one ARMv7 RPM: ${src}`)
  const file = path.join(dist, files[0])
  const arch = execFileSync('rpm', ['-qp', '--queryformat', '%{ARCH}', file], { encoding: 'utf8' }).trim()
  assert.strictEqual(arch, 'armv7hl', `wrong RPM architecture: ${file}`)
}

module.exports = { stageArm64Nedb, prepareArm64, prepareArmv7l, prepareArmAppImage, assertArmv7Rpm, assertArm32, nativeFiles }
