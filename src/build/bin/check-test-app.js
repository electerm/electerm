// Only on the build-only branch. Check each product before dist is cleared.
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const { spawnSync } = require('child_process')
const { tmpdir } = require('os')
const { extractFile, listPackage, uncache } = require('@electron/asar')
const { electronMajorVersion, LEGACY_MAJOR } = require('./inject-polyfills')
const { version } = require('../../../package.json')

function find (dir, names) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const p = path.join(dir, entry.name)
    if (names.includes(entry.name)) return p
    if (!/node_modules|Frameworks|\.unpacked/.test(entry.name)) {
      const res = find(p, names)
      if (res) return res
    }
  }
}

function checkedCommand (command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error) throw result.error
  assert.strictEqual(result.status, 0, result.stderr || command + ' failed')
  return result.stdout.trim()
}

function checkElf (file, machine) {
  const fd = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(20)
    assert.strictEqual(fs.readSync(fd, header, 0, header.length, 0), header.length, file)
    assert(header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])), 'not ELF: ' + file)
    assert.strictEqual(header[4], 2, 'not ELF64: ' + file)
    assert.strictEqual(header[5], 1, 'not little-endian: ' + file)
    assert.strictEqual(header.readUInt16LE(18), machine, 'wrong ELF architecture: ' + file)
  } finally {
    fs.closeSync(fd)
  }
}

function checkCrossProduct (file, reference, electronVersion) {
  const name = path.basename(file)
  const prefix = `electerm-${version}-`
  assert(name.startsWith(prefix), name)
  const target = name.slice(prefix.length)
  const match = /^linux-(ppc64le|ppc64el|riscv64|loong64|loongarch64)(-legacy)?\.(tar\.gz|deb)$/.exec(target)
  assert(match, 'unsupported cross product: ' + name)
  const [, arch, legacy, format] = match
  const isDeb = format === 'deb'
  const machine = arch.startsWith('ppc') ? 21 : arch === 'riscv64' ? 243 : 258
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'electerm-product-'))
  try {
    if (isDeb) {
      assert.strictEqual(checkedCommand('dpkg-deb', ['-f', file, 'Architecture']), arch)
      assert.strictEqual(checkedCommand('dpkg-deb', ['-f', file, 'Version']), version)
      checkedCommand('dpkg-deb', ['-x', file, dir])
    } else {
      checkedCommand('tar', ['-xzf', file, '-C', dir, '--no-same-owner'])
    }
    // Never find a sibling staging tree or mistake one deb variant for another.
    const root = isDeb ? path.join(dir, 'opt', 'electerm') : path.join(dir, name.slice(0, -7))
    const resources = path.join(root, 'resources')
    // The ppc64el deb currently intentionally uses the ppc64le tar update channel.
    const installSrc = arch === 'ppc64el' ? 'linux-ppc64le.tar.gz' : target
    const wrapped = !isDeb || (arch.startsWith('loong') && !legacy)
    checkElf(path.join(root, wrapped ? 'electerm-bin' : 'electerm'), machine)
    const pty = path.join(resources, 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release', 'pty.node')
    checkElf(pty, machine)
    checkResources(resources, installSrc, reference, electronVersion)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function checkResources (resources, src, reference, electronVersion) {
  const asar = path.join(resources, 'app.asar')
  const loose = path.join(resources, 'app')
  const archived = fs.existsSync(asar)
  // electron-builder recreates dist at the same path for each package.
  // ASAR caches headers by filename; discard offsets from the previous build.
  if (archived) uncache(asar)
  if (reference) uncache(reference)
  assert.strictEqual(archived, !src.includes('loose'))
  const read = archived
    ? file => extractFile(asar, path.normalize(file))
    : file => fs.readFileSync(path.join(loose, file))
  const pkg = JSON.parse(read('package.json'))
  assert.strictEqual(pkg.version, version)
  assert.strictEqual(pkg.main, 'app.js')
  // Cross-build scripts restore the root Electron pin after creating the x64
  // input ASAR, so pass the actual target version from the cross build.
  const refRead = reference ? file => extractFile(reference, path.normalize(file)) : null
  const refPkg = refRead ? JSON.parse(refRead('package.json')) : null
  const major = reference ? Number.parseInt(electronVersion, 10) : electronMajorVersion()
  assert(Number.isInteger(major), 'missing target Electron version')
  const bundled = major >= LEGACY_MAJOR
  assert.strictEqual(!pkg.dependencies.axios, bundled)
  if (refPkg) {
    assert.strictEqual(refPkg.version, version)
    assert.strictEqual(!refPkg.dependencies.axios, bundled, 'reference bundle mode mismatch')
  }
  const required = [
    'app.js', 'preload/preload.js', 'server/session-server.js', 'server/server.js',
    'lib/desktop-update-worker.js', 'assets/index.html', `assets/js/electerm-${version}.js`,
    'node_modules/node-pty/package.json', 'node_modules/serialport/package.json',
    'node_modules/@electerm/ssh2/lib/protocol/sntrup761.wasm',
    'node_modules/@electerm/electerm-locales/dist/cjs/list.json'
  ]
  for (const f of required) assert(read(f).length, f)
  const installSrc = read('lib/install-src.js').toString()
  assert(installSrc.includes(src), 'wrong install source: ' + src)
  if (bundled) {
    const chunks = refRead
      ? listPackage(reference).map(f => f.replace(/\\/g, '/').replace(/^\//, '')).filter(f => /^lib\/vendor-.*\.js$/.test(f))
      : fs.readdirSync('work/app/lib').filter(x => x.startsWith('vendor-')).map(x => 'lib/' + x)
    assert(chunks.length, 'no bundled dependencies')
    const expected = refRead || (f => fs.readFileSync(path.join('work/app', f)))
    for (const f of [...chunks, 'lib/install.sh', 'lib/install.ps1', 'lib/launch.ps1']) {
      assert(read(f).equals(expected(f)), f)
    }
  } else assert(read('widgets/protocol-legacy.js').length)
  return { archived, asar, loose, bundled }
}

function check (src, crossFile, reference, electronVersion) {
  const dir = crossFile ? path.dirname(crossFile) : 'dist'
  const ext = src.endsWith('.tar.gz') ? '.tar.gz' : path.extname(src)
  const file = crossFile || path.join(dir, fs.readdirSync(dir).find(x => x.endsWith(ext)) || 'missing')
  const size = fs.statSync(file).size
  assert(size > 10000000 && file.includes(version), file)
  if (crossFile) {
    assert(reference, 'missing input ASAR for cross product')
    checkCrossProduct(file, reference, electronVersion)
    console.log('[package-ok]', file, size, 'cross artifact inspected; runtime not run')
    return
  }
  const resources = find(dir, ['Resources', 'resources'])
  assert(resources, 'no app resources in ' + dir)
  const { archived, asar, loose, bundled } = checkResources(resources, src)
  console.log('[package-ok]', file, size, bundled ? 'bundled' : 'legacy', archived ? fs.statSync(asar).size : 'loose')
  if (src.includes('armv7l')) return
  const bin = ['../MacOS/electerm', '../electerm.exe', '../electerm-bin', '../electerm'].map(f => path.resolve(resources, f)).find(x => fs.existsSync(x))
  assert(bin, 'missing executable')
  const root = path.resolve(archived ? asar : loose)
  const modules = [
    'common/uid', 'lib/iterm-theme', 'server/session-local', 'server/session-ssh',
    'server/session-serial', 'node_modules/node-pty', 'node_modules/serialport'
  ]
  const code = `
    const root = ${JSON.stringify(root)}
    for (const name of ${JSON.stringify(modules)}) require(root + '/' + name)
    console.log('runtime-ok', process.arch, process.versions.electron)
  `
  const test = spawnSync(bin, ['-e', code], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 30000,
    encoding: 'utf8'
  })
  if (test.error) throw test.error
  assert.strictEqual(test.status, 0, test.stderr || 'runtime check failed for ' + src)
  assert.match(test.stdout, /runtime-ok/)
  console.log('[runtime-check]', src, test.status, test.stdout)
}

if (require.main === module) {
  process.chdir(path.resolve(__dirname, '../../..'))
  check(process.argv[2], process.argv[2], process.argv[3], process.argv[4])
}
module.exports = check
module.exports.checkCrossProduct = checkCrossProduct
module.exports.checkResources = checkResources
