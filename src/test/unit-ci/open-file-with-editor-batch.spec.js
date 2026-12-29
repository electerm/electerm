const test = require('node:test')
const assert = require('node:assert/strict')
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openFileWithEditor } = require('../../app/lib/open-file-with-editor')

test('Windows custom editor launch', { skip: process.platform !== 'win32' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'electerm editor '))
  const bin = join(root, 'bin')
  const marker = join(bin, 'ran.txt')
  const script = join(root, 'dump args.cjs')
  const log = join(root, 'argv.json')
  const file = join(root, 'report&100%PATH%!(draft) 文.txt')
  const originalPath = process.env.PATH
  t.after(() => {
    process.env.PATH = originalPath
    rmSync(root, { recursive: true, force: true })
  })

  mkdirSync(bin)
  process.env.PATH = `"${bin}"`
  writeFileSync(script, "require('fs').writeFileSync(require('path').join(__dirname, 'argv.json'), JSON.stringify(process.argv.slice(2)))\n")
  for (const name of ['custom.bat', 'other.cmd', 'code.cmd']) {
    writeFileSync(join(bin, name), '@echo ran > "%~dp0ran.txt"\r\n')
  }

  await t.test('rejects explicit and implicit batch scripts without running them', async () => {
    for (const command of ['custom', 'other.CMD', `"${join(bin, 'custom.BAT')}" --wait`]) {
      await assert.rejects(openFileWithEditor(file, command), /batch.*full path.*\.exe/i)
      assert.equal(existsSync(marker), false)
    }
  })

  await t.test('reports a missing editor with configuration guidance', async () => {
    await assert.rejects(openFileWithEditor(file, 'missing'), /not found.*\.exe/i)
  })

  await t.test('does not skip a batch file to run a different editor later on PATH', async () => {
    writeFileSync(join(root, 'other.exe'), '')
    process.env.PATH = `"${bin}";${root}`
    await assert.rejects(openFileWithEditor(file, 'other'), /unsupported.*other\.cmd/i)
    assert.equal(existsSync(marker), false)
  })

  // Stand in for an installed editor and record what a real Windows process receives.
  const editor = join(root, 'Code.exe')
  copyFileSync(process.execPath, editor)
  writeFileSync(join(bin, 'code'), '#!/bin/sh\n')
  await t.test('rejects code.cmd even when Code.exe is installed above bin', async () => {
    for (const command of ['code --wait', `"${join(bin, 'code.cmd')}" --wait`]) {
      await assert.rejects(openFileWithEditor(file, command), /code\.cmd.*batch.*full path.*\.exe/i)
      assert.equal(existsSync(marker), false)
    }
  })

  await t.test('the quoted executable path opens the editor with literal arguments', async () => {
    const directory = 'C:\\data\\'
    await openFileWithEditor(file, `"${editor}" "${script}" --wait --user-data-dir ${directory}`)
    assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')), ['--wait', '--user-data-dir', directory, file])
    rmSync(log)
  })

  await t.test('a native command on PATH works with or without .exe', async () => {
    process.env.PATH = root
    for (const command of ['code', 'code.exe']) {
      await openFileWithEditor(file, `${command} "${script}"`)
      assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')), [file])
      rmSync(log)
    }
  })
})
