const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')

const { openFileWithEditor } = require('../../app/lib/open-file-with-editor')

const isWindows = process.platform === 'win32'
const root = isWindows ? mkdtempSync(join(tmpdir(), 'electerm-batch-editor-')) : ''
const skip = !isWindows

const HOSTILE = "report&powershell;Set-Content('injected-marker.txt')('pwned')&.txt"
const EDITOR_NAME = 'electerm-probe-editor'
const EDITOR_CMD = `${EDITOR_NAME} --wait`

const editorDir = join(root, 'Probe Editor')
const logFile = join(root, 'argv.json')
const marker = join(root, 'injected-marker.txt')
const dumpArgs = join(root, 'dump-argv.cjs')
const originalCwd = process.cwd()
const originalPath = process.env.PATH

if (!skip) {
  mkdirSync(editorDir, { recursive: true })
  // Forward arguments like a batch editor and capture them independently of cmd's code page.
  writeFileSync(join(editorDir, `${EDITOR_NAME}.cmd`), '@echo off\r\n"%PROBE_NODE%" "%~dp0..\\dump-argv.cjs" %*\r\n')
  writeFileSync(join(editorDir, 'echo.cmd'), '@echo off\r\nexit /b 42\r\n')
  // VS Code ships an extensionless `code` next to `code.cmd`; PATHEXT must win.
  writeFileSync(join(editorDir, EDITOR_NAME), '#!/bin/sh\nexit 0\n')
  writeFileSync(dumpArgs, "require('fs').writeFileSync(require('path').join(__dirname, 'argv.json'), JSON.stringify(process.argv.slice(2)))\n")
}

function makeFile (name) {
  const path = join(root, `electerm-temp-00000000-0000-0000-0000-000000000000-${name}`)
  writeFileSync(path, 'remote content\n')
  return path
}

function reset () {
  for (const file of [logFile, marker]) {
    if (existsSync(file)) rmSync(file)
  }
}

async function waitFor (predicate, ms = 5000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline && !predicate()) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return predicate()
}

test.before(() => {
  if (skip) return
  process.env.PATH = editorDir + delimiter + process.env.PATH
  process.env.PROBE_NODE = process.execPath
  process.chdir(root)
})

test.after(() => {
  process.chdir(originalCwd)
  process.env.PATH = originalPath
  delete process.env.PROBE_NODE
  if (root) rmSync(root, { recursive: true, force: true })
})

test('a hostile filename reaches a batch editor literally and runs nothing', { skip }, async () => {
  reset()
  const file = makeFile(HOSTILE)

  await openFileWithEditor(file, EDITOR_CMD)

  assert.ok(await waitFor(() => existsSync(logFile)), 'batch editor was never invoked')
  assert.equal(existsSync(marker), false, 'cmd.exe executed part of the filename')
  assert.deepEqual(JSON.parse(readFileSync(logFile, 'utf8')), ['--wait', file])
})

test('a benign filename still opens in a batch editor', { skip }, async () => {
  reset()
  const file = makeFile('report.txt')

  await openFileWithEditor(file, EDITOR_CMD)

  assert.ok(await waitFor(() => existsSync(logFile)))
  assert.deepEqual(JSON.parse(readFileSync(logFile, 'utf8')), ['--wait', file])
  assert.equal(existsSync(marker), false)
})

test('a trailing backslash in an editor option stays separate from the filename', { skip }, async () => {
  reset()
  const file = makeFile('report.txt')
  const directory = 'C:\\data\\'

  await openFileWithEditor(file, `${EDITOR_NAME} --user-data-dir ${directory}`)

  assert.ok(await waitFor(() => existsSync(logFile)))
  assert.deepEqual(JSON.parse(readFileSync(logFile, 'utf8')), ['--user-data-dir', directory, file])
})

test('the PowerShell echo alias takes precedence over echo.cmd on PATH', { skip }, async () => {
  // Write-Output succeeds, whereas the shadowed batch file exits with code 42.
  await openFileWithEditor(makeFile('report.txt'), 'echo')
})

test('a failed batch process launch rejects the editor request', { skip }, async t => {
  reset()
  const originalComSpec = process.env.ComSpec
  t.after(() => { process.env.ComSpec = originalComSpec })
  process.env.ComSpec = join(root, 'missing-cmd.exe')

  await assert.rejects(() => openFileWithEditor(makeFile('report.txt'), EDITOR_CMD))
  assert.equal(existsSync(logFile), false)
})

test('a filename with % is refused rather than expanded by cmd.exe', { skip }, async () => {
  reset()
  const file = makeFile('report%COMSPEC%.txt')

  await assert.rejects(() => openFileWithEditor(file, EDITOR_CMD))

  assert.equal(existsSync(logFile), false, 'batch editor should not be invoked at all')
  assert.equal(existsSync(marker), false)
})

test('a filename with ! is refused rather than expanded by delayed expansion', { skip }, async () => {
  reset()
  const file = makeFile('report!COMSPEC!.txt')

  await assert.rejects(() => openFileWithEditor(file, EDITOR_CMD))

  assert.equal(existsSync(logFile), false)
  assert.equal(existsSync(marker), false)
})

test('an exe editor still receives a hostile filename as one argument', { skip }, async () => {
  reset()
  const file = makeFile(HOSTILE)
  const command = `"${process.execPath}" "${dumpArgs}"`

  await openFileWithEditor(file, command)

  assert.ok(await waitFor(() => existsSync(logFile)), 'exe editor was never invoked')
  assert.deepEqual(JSON.parse(readFileSync(logFile, 'utf8')), [file])
  assert.equal(existsSync(marker), false)
})
