const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')

const { openFileWithEditor } = require('../../app/lib/open-file-with-editor')

// A batch editor only re-parses the line when PowerShell leaves the path
// unquoted, which it does for arguments without whitespace.
const isWindows = process.platform === 'win32'
const root = isWindows ? mkdtempSync(join(tmpdir(), 'electerm-batch-editor-')) : ''
const skip = !isWindows || /\s/.test(root)

const HOSTILE = "report&powershell;Set-Content('injected-marker.txt')('pwned')&.txt"
const EDITOR_NAME = 'electerm-probe-editor'
const EDITOR_CMD = `${EDITOR_NAME} --wait`

const editorDir = join(root, 'Probe Editor')
const logFile = join(editorDir, 'args.log')
const marker = join(root, 'injected-marker.txt')
const argvOut = join(root, 'exe-argv.txt')
const originalCwd = process.cwd()
const originalPath = process.env.PATH

if (!skip) {
  mkdirSync(editorDir, { recursive: true })
  writeFileSync(join(editorDir, `${EDITOR_NAME}.cmd`), '@echo off\r\n>>"%~dp0args.log" echo ARGS: %*\r\n')
  // VS Code ships an extensionless `code` next to `code.cmd`; PATHEXT must win.
  writeFileSync(join(editorDir, EDITOR_NAME), '#!/bin/sh\nexit 0\n')
  writeFileSync(join(root, 'dump-argv.cjs'), "require('fs').writeFileSync(process.env.PROBE_ARGV_OUT, process.argv[process.argv.length - 1])\n")
}

function makeFile (name) {
  const path = join(root, `electerm-temp-00000000-0000-0000-0000-000000000000-${name}`)
  writeFileSync(path, 'remote content\n')
  return path
}

function reset () {
  for (const file of [logFile, marker, argvOut]) {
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
  process.env.PROBE_ARGV_OUT = argvOut
  process.chdir(root)
})

test.after(() => {
  process.chdir(originalCwd)
  process.env.PATH = originalPath
  delete process.env.PROBE_ARGV_OUT
  if (root) rmSync(root, { recursive: true, force: true })
})

test('a hostile filename reaches a batch editor literally and runs nothing', { skip }, async () => {
  reset()
  const file = makeFile(HOSTILE)

  await openFileWithEditor(file, EDITOR_CMD)

  assert.ok(await waitFor(() => existsSync(logFile)), 'batch editor was never invoked')
  assert.equal(existsSync(marker), false, 'cmd.exe executed part of the filename')
  assert.ok(readFileSync(logFile, 'utf8').includes(file), 'batch editor did not receive the whole path')
})

test('a benign filename still opens in a batch editor', { skip }, async () => {
  reset()
  const file = makeFile('report.txt')

  await openFileWithEditor(file, EDITOR_CMD)

  assert.ok(await waitFor(() => existsSync(logFile)))
  assert.ok(readFileSync(logFile, 'utf8').includes(file))
  assert.equal(existsSync(marker), false)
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
  const command = `"${process.execPath}" "${join(root, 'dump-argv.cjs')}"`

  await openFileWithEditor(file, command)

  assert.ok(await waitFor(() => existsSync(argvOut)), 'exe editor was never invoked')
  assert.equal(readFileSync(argvOut, 'utf8'), file)
  assert.equal(existsSync(marker), false)
})
