const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const prepareWindowsPty = require('../../build/bin/prepare-windows-pty')

const files = ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe']

function stagedPty (t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'electerm-pty-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(join(dir, 'binding.gyp'), '')
  for (const arch of ['x64', 'arm64']) {
    const source = join(dir, 'prebuilds', 'win32-' + arch)
    fs.mkdirSync(join(source, 'conpty'), { recursive: true })
    for (const file of files) {
      fs.writeFileSync(join(source, file), arch + '/' + file)
    }
  }
  return dir
}

for (const arch of ['x64', 'arm64']) {
  test('stage the matching Windows ' + arch + ' ConPTY runtime for ASAR unpacking', t => {
    const dir = stagedPty(t)
    prepareWindowsPty(dir, arch)
    const release = join(dir, 'build', 'Release')
    for (const file of files) {
      assert.equal(fs.readFileSync(join(release, file), 'utf8'), arch + '/' + file)
    }
    assert.ok(!fs.existsSync(join(dir, 'binding.gyp')), 'electron-rebuild must leave the runtime intact')
    assert.ok(!fs.existsSync(join(dir, 'prebuilds')))
  })
}

test('fail packaging when the selected OpenConsole runtime is missing', t => {
  const dir = stagedPty(t)
  fs.unlinkSync(join(dir, 'prebuilds/win32-x64/conpty/OpenConsole.exe'))
  assert.throws(() => prepareWindowsPty(dir, 'x64'), /OpenConsole\.exe/)
})
