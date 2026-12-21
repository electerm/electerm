const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const childProcess = require('node:child_process')
const { prepareLinuxLauncher } = require('../../build/bin/prepare-linux-launcher')

function build (t, target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm launcher-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const exe = path.join(dir, 'electerm')
  const pty = path.join(dir, 'resources/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node')
  fs.mkdirSync(path.dirname(pty), { recursive: true })
  fs.writeFileSync(pty, '')
  fs.writeFileSync(path.join(dir, 'chrome-sandbox'), 'sandbox')
  fs.writeFileSync(exe, '#!/bin/sh\nprintf "<%s>" "$@"\n', { mode: 0o755 })
  const readelf = t.mock.method(childProcess, 'execFileSync', (cmd, args) => {
    assert.equal(cmd, 'readelf')
    if (args.includes(pty)) return 'Name: GLIBC_2.35  Flags: none  Version: 2'
    assert.deepEqual(args, ['--version-info', exe])
    return `
  Name: GLIBC_2.9  Flags: none  Version: 2
  Name: GLIBC_2.40  Flags: WEAK  Version: 3
  Name: GLIBC_2.34  Flags: none  Version: 2
  Name: GLIBCXX_3.4.30  Flags: none  Version: 3`
  })
  try {
    prepareLinuxLauncher(dir, 'electerm-1.2.3-linux-' + target)
  } finally {
    readelf.mock.restore()
  }
  return { dir, launcher: fs.readFileSync(exe, 'utf8') }
}

test('only recommend legacy packages that exist, preserving the format and architecture', t => {
  for (const target of ['x64.tar.gz', 'amd64.deb', 'x86_64.AppImage', 'aarch64.rpm', 'armv7l.deb', 'loongarch64.deb']) {
    const { launcher } = build(t, target)
    assert.ok(launcher.includes('electerm-1.2.3-linux-' + target.replace('.', '-legacy.')))
    assert.ok(launcher.includes('glibc_at_least 2.34'))
    assert.equal(launcher.includes('pkexec'), target.endsWith('.tar.gz'))
  }
  for (const target of ['x64-legacy.tar.gz', 'arm64-legacy.deb', 'riscv64.tar.gz', 'ppc64le.tar.gz']) {
    const { launcher } = build(t, target)
    assert.ok(!launcher.includes('GNU_LIBC_VERSION'))
    assert.equal(launcher.includes('pkexec'), target.endsWith('.tar.gz'))
  }
})

const noShell = process.platform === 'win32' && childProcess.spawnSync('sh', ['-c', 'true']).status !== 0

test('old glibc shows the download before sandbox setup or Electron startup', { skip: noShell }, t => {
  const { dir } = build(t, 'x64.tar.gz')
  const result = childProcess.spawnSync('sh', ['-c', `
    getconf() { echo 'glibc 2.9'; }
    unshare() { echo unexpected; }
    zenity() { echo "$@"; }
    . ./electerm
  `, './electerm'], {
    cwd: dir,
    env: { ...process.env, LC_ALL: '', LC_MESSAGES: 'zh_CN.UTF-8', DISPLAY: ':1' },
    encoding: 'utf8'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /当前系统.*2\.9.*2\.34/)
  assert.match(result.stderr, /electerm-1\.2\.3-linux-x64-legacy\.tar\.gz/)
  assert.match(result.stderr, /releases\/tag\/v1\.2\.3/)
  assert.ok(result.stdout.includes(result.stderr.trim()))
  assert.doesNotMatch(result.stdout, /unexpected/)
})

test('an incompatible optional module warns without blocking startup', { skip: noShell }, t => {
  const { dir } = build(t, 'loong64.deb')
  const result = childProcess.spawnSync('sh', ['-c', `
    getconf() { echo 'glibc 2.34'; }
    . ./electerm
  `, './electerm', 'ssh'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', DISPLAY: '', WAYLAND_DISPLAY: '' }
  })
  assert.equal(result.status, 0)
  assert.equal(result.stdout, '<ssh>')
  assert.match(result.stderr, /components require glibc 2\.35/)
  assert.match(result.stderr, /LoongArch old-world ABI/)
})

test('compatible or unknown glibc passes arguments unchanged', { skip: noShell }, t => {
  const { dir } = build(t, 'amd64.deb')
  for (const version of ['glibc 2.35', 'glibc 2.40', 'glibc 3.0', 'glibc unknown', 'musl 1.2', '']) {
    const result = childProcess.spawnSync('sh', ['-c', `
      getconf() { [ -n "$VERSION" ] && echo "$VERSION"; }
      . ./electerm
    `, './electerm', 'two words', '--flag'], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, VERSION: version, DISPLAY: '', WAYLAND_DISPLAY: '' }
    })
    assert.equal(result.status, 0)
    assert.equal(result.stderr, '')
    assert.equal(result.stdout, '<two words><--flag>')
  }
})
