// Only on the build-only branch. Check each product before dist is cleared.
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const { spawnSync } = require('child_process')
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

function check (src, crossFile) {
  const dir = crossFile ? path.dirname(crossFile) : 'dist'
  const ext = src.endsWith('.tar.gz') ? '.tar.gz' : path.extname(src)
  const file = crossFile || path.join(dir, fs.readdirSync(dir).find(x => x.endsWith(ext)) || 'missing')
  const size = fs.statSync(file).size
  assert(size > 10000000 && file.includes(version), file)
  const resources = find(dir, ['Resources', 'resources'])
  assert(resources, 'no app resources in ' + dir)
  const asar = path.join(resources, 'app.asar')
  const loose = path.join(resources, 'app')
  const archived = fs.existsSync(asar)
  assert.strictEqual(archived, !src.includes('loose'))
  let read
  if (archived) {
    const data = fs.readFileSync(asar)
    const header = JSON.parse(data.subarray(16, 16 + data.readUInt32LE(12)).toString())
    const start = 8 + data.readUInt32LE(4)
    read = file => {
      const item = file.split('/').reduce((node, part) => node?.files?.[part], header)
      assert(item && item.size, 'missing ' + file)
      if (item.unpacked) return fs.readFileSync(path.join(asar + '.unpacked', file))
      return data.subarray(start + Number(item.offset), start + Number(item.offset) + item.size)
    }
  } else {
    read = file => fs.readFileSync(path.join(loose, file))
  }
  const pkg = JSON.parse(read('package.json'))
  assert.strictEqual(pkg.version, version)
  assert.strictEqual(pkg.main, 'app.js')
  const bundled = !require('./inject-polyfills').electronMajorVersion() || require('./inject-polyfills').electronMajorVersion() >= 25
  assert.strictEqual(!pkg.dependencies.axios, bundled)
  for (const f of ['app.js', 'preload/preload.js', 'server/session-server.js', 'server/server.js', 'lib/desktop-update-worker.js', 'assets/index.html', 'assets/js/electerm-' + version + '.js', 'node_modules/node-pty/package.json', 'node_modules/serialport/package.json', 'node_modules/@electerm/ssh2/lib/protocol/sntrup761.wasm', 'node_modules/@electerm/electerm-locales/dist/cjs/list.json']) {
    assert(read(f).length, f)
  }
  if (!crossFile) assert(read('lib/install-src.js').toString().includes(src), 'wrong install source')
  if (bundled) {
    for (const f of fs.readdirSync('work/app/lib').filter(x => x.startsWith('vendor-')).concat(['install.sh', 'install.ps1', 'launch.ps1'])) {
      assert(read('lib/' + f).equals(fs.readFileSync('work/app/lib/' + f)), f)
    }
  } else assert(read('widgets/protocol-legacy.js').length)
  console.log('[package-ok]', file, size, bundled ? 'bundled' : 'legacy', archived ? fs.statSync(asar).size : 'loose')
  if (crossFile || src.includes('armv7l')) return
  const bin = ['../MacOS/electerm', '../electerm.exe', '../electerm-bin', '../electerm'].map(f => path.resolve(resources, f)).find(x => fs.existsSync(x))
  assert(bin, 'missing executable')
  const root = path.resolve(archived ? asar : loose)
  const code = 'const root=' + JSON.stringify(root) + ';for(const m of ["common/uid","lib/iterm-theme","server/session-local","server/session-ssh","server/session-serial","node_modules/node-pty","node_modules/serialport"]) require(root+"/"+m);console.log("runtime-ok",process.arch,process.versions.electron)'
  const test = spawnSync(bin, ['-e', code], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 30000, encoding: 'utf8' })
  console.log('[runtime-check]', src, test.status, test.stdout, (test.stderr || '').slice(-1000), test.error || '')
  if (test.status !== 0) console.log('::warning::Check runtime for ' + src)
}

if (require.main === module) {
  process.chdir(path.resolve(__dirname, '../../..'))
  check(process.argv[2], process.argv[2])
}
module.exports = check
