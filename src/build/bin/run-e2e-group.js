#!/usr/bin/env node
/**
 * Run one e2e CI group from src/test/e2e/groups.json.
 *
 *   node src/build/bin/run-e2e-group.js 1
 *
 * Replaces `playwright test src/test/e2e/00*.js`: the prefix globs split the
 * suite 57/14/18/6 and never matched 099.* / 0991.* at all. The manifest is
 * built from measured timings by src/build/bin/test-groups.js.
 *
 * Extra arguments after the group number go to playwright, so
 * `node src/build/bin/run-e2e-group.js 2 --grep bookmark` still works.
 * CI provisions one local SSH fixture per E2E_WORKERS slot. Playwright
 * schedules whole files across the slots and produces one timing report.
 */
const { spawn } = require('node:child_process')
const { readFileSync, existsSync, readdirSync } = require('node:fs')
const { resolve, join, relative } = require('node:path')
const { playwrightSelectsTests } = require('../../test/common/partial-run')

const cwd = resolve(__dirname, '../../..')
const argv = process.argv.slice(2)
const group = Number(argv[0])
const rest = argv.slice(1)

const manifestPath = resolve(cwd, 'src/test/e2e/groups.json')
if (!existsSync(manifestPath)) {
  console.error('[run-e2e-group] missing src/test/e2e/groups.json, run: npm run test-regroup')
  process.exit(1)
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (!Number.isInteger(group) || group < 1 || group > manifest.groups.length) {
  console.error(`[run-e2e-group] group must be 1..${manifest.groups.length}, got ${argv[0]}`)
  process.exit(1)
}
const entry = manifest.groups[group - 1]
const files = entry.files.map(f => resolve(cwd, f))
const missing = files.filter(f => !existsSync(f))
if (missing.length) {
  console.error(`[run-e2e-group] manifest lists files that no longer exist:\n  ${missing.join('\n  ')}\nrun: npm run test-regroup`)
  process.exit(1)
}
// the manifest is a snapshot: a spec added after it was generated runs in no
// group at all, which is how 099.* and 0991.* stayed out of CI unnoticed
const listed = new Set(manifest.groups.flatMap(g => g.files))
const unlisted = readdirSync(resolve(cwd, 'src/test/e2e'))
  .filter(f => f.endsWith('.spec.js') && f !== 'zz-debug.spec.js')
  .map(f => `src/test/e2e/${f}`)
  .filter(f => !listed.has(f))
if (unlisted.length) {
  const message = `[run-e2e-group] ${unlisted.length} spec(s) in no group, run: npm run test-regroup\n  ${unlisted.join('\n  ')}`
  // a warning is what let 099.* stay out of CI unnoticed: on a runner the job
  // has to go red, locally it is only a reminder while writing a new spec
  if (process.env.CI) {
    console.error(message)
    process.exit(1)
  }
  console.warn(message)
}
// Playwright treats positional arguments as regexes matched against test paths,
// so a Windows absolute path (E:\dev\... where \d and \e are escapes) matches
// nothing. Forward-slash paths relative to cwd work on every platform.
const filters = entry.files.map(f => relative(cwd, resolve(cwd, f)).split('\\').join('/'))

const cli = join(cwd, 'node_modules', '@playwright', 'test', 'cli.js')
const config = 'src/test/e2e/playwright.config.js'
// A run that selects only some of a spec's tests no longer measures its cost.
// Anything else (--timeout, --retries) still measures whole specs, and the
// partitioner merges per file and estimates what no report covers, so those
// measurements are worth keeping.
const partial = playwrightSelectsTests(rest)
const env = {
  ...process.env,
  E2E_GROUP: String(group),
  E2E_TIMING_FILE: process.env.E2E_TIMING_FILE ||
    `test-timings/e2e-timing-${group}${partial ? '-partial' : ''}.json`,
  ...(partial ? { E2E_TIMING_PARTIAL: '1' } : {})
}

function run (command, args, label, detail) {
  return new Promise(resolve => {
    console.log(`[run-e2e-group] group ${group}: ${label} (${detail})`)
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' })
    child.on('error', err => {
      console.error(`[run-e2e-group] ${label} failed to start: ${err.message}`)
      resolve(1)
    })
    child.on('close', code => resolve(code ?? 1))
  })
}

async function main () {
  const hasUnitCi = manifest.unitCiGroup === group
  const e2eMs = entry.estimatedMs - (hasUnitCi ? manifest.unitCiMs : 0)
  const e2eCode = await run(
    process.execPath,
    [cli, 'test', '--config', config, ...filters, ...rest],
    'playwright',
    `${filters.length} specs, ~${Math.round(e2eMs / 1000)}s summed`
  )
  let unitCode = 0
  if (hasUnitCi) {
    // run even when e2e failed: the job should report both suites, and the
    // unit-ci timings are needed to keep the groups balanced
    unitCode = await run(
      process.execPath,
      [join(cwd, 'src/build/bin/run-unit-ci.js')],
      'unit-ci',
      `~${Math.round((manifest.unitCiMs || 0) / 1000)}s`
    )
  }
  process.exit(e2eCode || unitCode)
}

main()
