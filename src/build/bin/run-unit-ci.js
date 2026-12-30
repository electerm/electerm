#!/usr/bin/env node
/**
 * Run the unit-ci suite with one completely fresh environment per spec file.
 *
 * `node --test src/test/unit-ci/*.spec.js` already gives each file its own
 * process, but every process inherited the same HOME / USERPROFILE / TMPDIR and
 * the same DATA_PATH (the repo .env sets DATA_PATH=temp/data). So specs shared
 * one data folder, and any spec that resolves a path from the real home wrote
 * into the developer's own profile.
 *
 * Here every file gets its own temp root holding home/, data/ and tmp/, wired
 * into HOME, USERPROFILE, XDG_*, DATA_PATH, TMPDIR, TEMP and TMP. Nothing is
 * shared between files and nothing touches the real user profile. Roots are
 * removed afterwards.
 *
 *   node src/build/bin/run-unit-ci.js                 # whole suite
 *   node src/build/bin/run-unit-ci.js db-init.spec.js # one file, by name or path
 *   node src/build/bin/run-unit-ci.js --concurrency=4
 *
 * Per-file wall time is measured here (it includes module load, which the test
 * durations do not) and merged with the per-test detail from
 * src/test/reporters/node-timing.js into test-timings/unit-ci-timing.json.
 */
const { spawn } = require('node:child_process')
const { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync } = require('node:fs')
const { tmpdir, availableParallelism } = require('node:os')
const { join, resolve, relative, basename } = require('node:path')
const { pathToFileURL } = require('node:url')
const inheritedInstanceEnvKeys = require('../../test/common/inherited-instance-env')

const cwd = resolve(__dirname, '../../..')
const specDir = resolve(cwd, 'src/test/unit-ci')
const argv = process.argv.slice(2)
const flag = name => argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1]
const rest = argv.filter(a => !a.startsWith('--'))
// the wall clock is what a CI job pays, so it is only comparable between runs
// at the same worker count; UNIT_CI_CONCURRENCY pins it (the Linux container has
// more cores than the ubuntu runner it replicates)
const concurrency = Math.max(1,
  Number(flag('concurrency')) || Number(process.env.UNIT_CI_CONCURRENCY) || availableParallelism())
const keepRoots = argv.includes('--keep-roots')
const rel = p => relative(cwd, p).split('\\').join('/')

function selectFiles () {
  const all = readdirSync(specDir).filter(f => f.endsWith('.spec.js')).sort()
  if (!rest.length) {
    return all.map(f => join(specDir, f))
  }
  const picked = []
  for (const arg of rest) {
    const abs = resolve(cwd, arg)
    const named = all.find(f => f === arg || f === basename(arg))
    const match = existsSync(abs) ? abs : named ? join(specDir, named) : null
    if (!match || !existsSync(match)) {
      console.error(`[unit-ci] no such spec: ${arg}`)
      process.exit(1)
    }
    picked.push(match)
  }
  return [...new Set(picked)].sort()
}

function makeRoot () {
  // macOS's default TMPDIR leaves too little space for nested Unix socket
  // paths in the single-instance and ssh-agent tests.
  const root = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'electerm-unit-ci-'))
  const home = join(root, 'home')
  const data = join(root, 'data')
  const tmp = join(root, 'tmp')
  for (const d of [home, data, tmp]) {
    mkdirSync(d, { recursive: true })
  }
  // Electron/Chromium known folders on Windows resolve under USERPROFILE
  mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true })
  mkdirSync(join(home, 'AppData', 'Local'), { recursive: true })
  return { root, home, data, tmp }
}

function runFile (file) {
  const { root, home, data, tmp } = makeRoot()
  const timingFile = join(root, 'timing.json')
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    DATA_PATH: data,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    UNIT_CI_TIMING_FILE: timingFile,
    UNIT_CI_ROOT: root
  }
  // a value inherited from the developer's shell would point the app back at
  // their real instance, exactly like the e2e launches
  for (const key of inheritedInstanceEnvKeys) {
    delete env[key]
  }
  const args = [
    '--test',
    '--test-reporter=spec',
    '--test-reporter=' + pathToFileURL(join(cwd, 'src/test/reporters/node-timing.js')).href,
    '--test-reporter-destination=stdout',
    '--test-reporter-destination=stdout',
    file
  ]
  const started = Date.now()
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit' })
    let settled = false
    const finish = code => {
      if (settled) {
        return
      }
      settled = true
      const wallMs = Date.now() - started
      let detail = { files: [], tests: [] }
      if (existsSync(timingFile)) {
        try {
          detail = JSON.parse(readFileSync(timingFile, 'utf8'))
        } catch {
          // a crashed worker may leave a partial file; the wall time still counts
        }
      }
      if (!keepRoots) {
        try {
          rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
        } catch {
          // Windows keeps a lock on a file a killed child still holds; the OS
          // temp dir is the right place to leave that behind
        }
      }
      resolve({ file: rel(file), wallMs, code, detail })
    }
    child.on('error', err => {
      console.error(`[unit-ci] ${rel(file)} failed to start: ${err.message}`)
      finish(1)
    })
    child.on('close', code => finish(code ?? 1))
  })
}

async function main () {
  const files = selectFiles()
  console.log(`[unit-ci] ${files.length} spec files, ${concurrency} concurrent, one fresh home/data/tmp per file`)
  const started = Date.now()
  const results = []
  let next = 0
  async function worker () {
    while (next < files.length) {
      const file = files[next++]
      results.push(await runFile(file))
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker))

  results.sort((a, b) => b.wallMs - a.wallMs)
  const failed = results.filter(r => r.code !== 0)
  const tests = results.flatMap(r => (r.detail.tests || []).map(t => ({ ...t, file: r.file })))
  // a subset run must not replace the whole suite's measurement: the partitioner
  // prices the unit-ci job from this file's wall clock
  const partial = rest.length > 0
  const report = {
    kind: 'unit-ci',
    partial,
    startedAt: new Date(started).toISOString(),
    wallMs: Date.now() - started,
    totalMs: results.reduce((s, r) => s + r.wallMs, 0),
    concurrency,
    files: results.map(r => ({
      file: r.file,
      duration: r.wallMs,
      tests: (r.detail.tests || []).filter(t => t.type !== 'suite').length,
      failed: (r.detail.tests || []).filter(t => t.type !== 'suite' && t.status === 'failed').length,
      exitCode: r.code
    })),
    tests
  }
  const defaultOut = partial
    ? 'test-timings/unit-ci-timing-partial.json'
    : 'test-timings/unit-ci-timing.json'
  const out = resolve(cwd, process.env.UNIT_CI_TIMING_FILE || defaultOut)
  mkdirSync(join(out, '..'), { recursive: true })
  writeFileSync(out, JSON.stringify(report, null, 2))

  const lines = [
    '',
    `[unit-ci] ${results.length} files, ${failed.length} failed, summed ${(report.totalMs / 1000).toFixed(1)}s, wall ${(report.wallMs / 1000).toFixed(1)}s`,
    `[unit-ci] timings: ${rel(out)}`
  ]
  for (const r of results.slice(0, Number(process.env.UNIT_CI_TIMING_TOP || 20))) {
    lines.push(`  ${(r.wallMs / 1000).toFixed(2).padStart(8)}s  ${r.file}${r.code ? '  FAILED' : ''}`)
  }
  if (failed.length) {
    lines.push(`[unit-ci] failed files: ${failed.map(f => f.file).join(', ')}`)
  }
  console.log(lines.join('\n'))
  process.exit(failed.length ? 1 : 0)
}

main()
