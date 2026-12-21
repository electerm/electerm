const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { execFileSync } = require('node:child_process')
const { createPackage } = require('@electron/asar')
const { checkCrossProduct, checkResources } = require('../../build/bin/check-test-app')
const { version } = require('../../../package.json')

function put (root, name, data = 'fixture') {
  const file = path.join(root, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}

function elf (machine) {
  const header = Buffer.alloc(64)
  header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
  header.writeUInt16LE(machine, 18)
  return header
}

async function makeAsar (dir, filename, electron, installSrc, missingVendor = false) {
  const root = fs.mkdtempSync(path.join(dir, 'input-'))
  put(root, 'package.json', JSON.stringify({ version, main: 'app.js', dependencies: electron.startsWith('22') ? { axios: '1' } : {} }))
  for (const name of [
    'app.js', 'preload/preload.js', 'server/session-server.js', 'server/server.js',
    'lib/desktop-update-worker.js', 'assets/index.html', `assets/js/electerm-${version}.js`,
    'node_modules/node-pty/package.json', 'node_modules/serialport/package.json',
    'node_modules/@electerm/ssh2/lib/protocol/sntrup761.wasm',
    'node_modules/@electerm/electerm-locales/dist/cjs/list.json',
    'lib/install.sh', 'lib/install.ps1', 'lib/launch.ps1', 'widgets/protocol-legacy.js'
  ]) put(root, name)
  put(root, 'lib/install-src.js', `module.exports = '${installSrc}'`)
  if (!missingVendor) put(root, 'lib/vendor-example.js')
  await createPackage(root, filename)
}

async function product (dir, arch, format, electron, machine, missingVendor = false, wrongSrc = false) {
  const suffix = `linux-${arch}.${format}`
  const filename = path.join(dir, `electerm-${version}-${suffix}`)
  const stage = fs.mkdtempSync(path.join(dir, 'stage-'))
  const deb = format === 'deb'
  const root = deb ? path.join(stage, 'opt/electerm') : path.join(stage, path.basename(filename, '.tar.gz'))
  const wrapped = !deb || ['loong64', 'loongarch64'].includes(arch)
  put(root, wrapped ? 'electerm-bin' : 'electerm', elf(machine))
  put(root, 'resources/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node', elf(machine))
  await makeAsar(dir, path.join(root, 'resources/app.asar'), electron, wrongSrc ? 'linux-x64.tar.gz' : arch === 'ppc64el' ? 'linux-ppc64le.tar.gz' : suffix, missingVendor)
  if (deb) {
    put(stage, 'DEBIAN/control', `Package: electerm\nVersion: ${version}\nArchitecture: ${arch.replace('-legacy', '')}\nMaintainer: Electerm\nDescription: Fixture\n`)
    execFileSync('dpkg-deb', ['--build', stage, filename])
  } else {
    execFileSync('tar', ['-czf', filename, '-C', stage, path.basename(root)])
  }
  fs.rmSync(stage, { recursive: true, force: true })
  return filename
}

const linuxOnly = { skip: process.platform !== 'linux' }

test('checks each cross archive, without the app staging tree', linuxOnly, async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'electerm-cross-check-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const reference = path.join(dir, 'reference.asar')
  await makeAsar(dir, reference, '44.11.5', 'linux-riscv64.tar.gz')
  for (const [arch, format, machine] of [
    ['riscv64', 'tar.gz', 243], ['riscv64', 'deb', 243],
    ['ppc64le', 'tar.gz', 21], ['ppc64el', 'deb', 21],
    ['loong64', 'tar.gz', 258], ['loong64', 'deb', 258], ['loongarch64', 'deb', 258]
  ]) {
    const file = await product(dir, arch, format, '44.11.5', machine)
    checkCrossProduct(file, reference, '44.11.5')
  }
  // A real valid sibling ASAR must not make an incomplete product pass.
  put(dir, 'resources/app.asar', fs.readFileSync(reference))
  const incomplete = await product(dir, 'riscv64', 'tar.gz', '44.11.5', 243, true)
  assert.throws(() => checkCrossProduct(incomplete, reference, '44.11.5'), /vendor-example/)
  const wrongInstallSrc = await product(dir, 'riscv64', 'deb', '44.11.5', 243, false, true)
  assert.throws(() => checkCrossProduct(wrongInstallSrc, reference, '44.11.5'), /wrong install source/)
  const wrongArch = await product(dir, 'riscv64', 'tar.gz', '44.11.5', 62)
  assert.throws(() => checkCrossProduct(wrongArch, reference, '44.11.5'), /wrong ELF architecture/)
})

test('legacy cross archives use their input Electron version, not the restored root pin', linuxOnly, async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'electerm-cross-legacy-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const reference = path.join(dir, 'reference.asar')
  await makeAsar(dir, reference, '22.3.27', 'linux-loong64-legacy.tar.gz', true)
  for (const [arch, format] of [['loong64-legacy', 'tar.gz'], ['loong64-legacy', 'deb'], ['loongarch64-legacy', 'deb']]) {
    checkCrossProduct(await product(dir, arch, format, '22.3.27', 258, true), reference, '22.3.27')
  }
})

test('does not reuse cached ASAR headers when dist is rebuilt at the same path', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'electerm-rebuilt-asar-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const archive = path.join(dir, 'app.asar')
  const reference = path.join(dir, 'reference.asar')
  for (const [electron, src, legacy] of [['44.11.5', 'linux-x64.tar.gz', false], ['22.3.27', 'linux-amd64.deb', true]]) {
    await makeAsar(dir, archive, electron, src, legacy)
    await makeAsar(dir, reference, electron, src, legacy)
    assert.strictEqual(checkResources(dir, src, reference, electron).bundled, !legacy)
  }
})
