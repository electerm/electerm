#!/usr/bin/env node
/**
 * Partition the e2e specs into CI groups of roughly equal measured cost.
 *
 * test1..test4 used to be file name prefixes (00*, 01*, 02*, 03*), which gave
 * 57/14/18/6 files and left 099.* and 0991.* in no group at all. This replaces
 * that with a manifest built from the timings the reporters record, so the four
 * jobs finish at about the same time.
 *
 *   node src/build/bin/test-groups.js                 # rewrite the manifest
 *   node src/build/bin/test-groups.js --dry-run       # print the split only
 *   node src/build/bin/test-groups.js --groups=4
 *
 * Inputs: every test-timings/*timing*.json plus any extra paths given with
 * --timing=<file> (repeatable). CI uploads one per job; download them all into
 * test-timings/ before regrouping. A spec with no measurement is estimated from
 * its test count times the median measured cost per test, so a newly added file
 * lands in a sane group instead of piling into group 1.
 *
 * The unit-ci suite is a single extra load on whichever group is lightest after
 * the e2e split, because npm run test3 used to carry it and it is not an e2e
 * spec. --unit-ci-group=<n> pins it, --no-unit-ci leaves it out.
 */
const { readFileSync, writeFileSync, readdirSync, existsSync } = require('node:fs')
const { join, relative, resolve } = require('node:path')

const cwd = resolve(__dirname, '../../..')
const argv = process.argv.slice(2)
const flag = name => argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1]
const has = name => argv.includes(`--${name}`)

const groupCount = Number(flag('groups') || 4)
// rough cost of the whole unit-ci suite on a CI runner, used only until a run
// has measured it; leaving it out would drop the suite from every group
const UNIT_CI_FALLBACK_MS = 60000
const manifestPath = resolve(cwd, flag('out') || 'src/test/e2e/groups.json')
const e2eDir = resolve(cwd, 'src/test/e2e')
const rel = p => relative(cwd, p).split('\\').join('/')

function collectTimings () {
  const paths = argv.filter(a => a.startsWith('--timing=')).map(a => resolve(cwd, a.split('=')[1]))
  const dir = resolve(cwd, 'test-timings')
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (/timing.*\.json$/.test(name)) {
        paths.push(join(dir, name))
      }
    }
  }
  const e2e = new Map()
  let unitCiMs = 0
  const sources = []
  for (const p of [...new Set(paths)]) {
    let report
    try {
      report = JSON.parse(readFileSync(p, 'utf8'))
    } catch (e) {
      console.error(`[test-groups] skipping ${rel(p)}: ${e.message}`)
      continue
    }
    sources.push(rel(p))
    // a grep/shard run measures only part of a spec, and a subset unit-ci run
    // says nothing about the whole suite's wall clock
    if (report.partial) {
      continue
    }
    if (report.kind === 'unit-ci') {
      // parallel workers: the wall clock is what the job actually pays
      unitCiMs = Math.max(unitCiMs, report.wallMs || report.totalMs || 0)
      continue
    }
    for (const f of report.files || []) {
      const prev = e2e.get(f.file)
      const next = { duration: f.duration, tests: f.tests || 1, failed: f.failed || 0 }
      // a spec measured in several runs keeps its slowest passing result: the
      // split has to hold on a loaded runner, not only on the fastest one. A
      // failed run never outranks a passing one -- a timeout cap is not a cost,
      // and re-measuring a spec green has to replace its failed measurement.
      const better = !prev ||
        (prev.failed > 0 && next.failed === 0) ||
        ((prev.failed > 0) === (next.failed > 0) && next.duration > prev.duration)
      if (better) {
        e2e.set(f.file, next)
      }
    }
  }
  return { e2e, unitCiMs, sources }
}

function specFiles () {
  return readdirSync(e2eDir)
    .filter(f => f.endsWith('.spec.js') && f !== 'zz-debug.spec.js')
    .map(f => rel(join(e2eDir, f)))
    .sort()
}

/**
 * Every test in a spec launches its own Electron app and waits out the startup
 * delay, so the test count is the one cost signal available before any timing
 * exists. Both it() and test() declare tests here, and a spec that declares
 * neither (or generates them in a loop) still costs at least one launch.
 */
function testCount (file) {
  const source = readFileSync(resolve(cwd, file), 'utf8')
  const found = source.match(/^\s*(?:it|test)(?:\.only)?\s*\(/gm)
  return Math.max(1, found ? found.length : 0)
}

/** Longest-processing-time first: drop the biggest job on the lightest group. */
function partition (items, groups) {
  const buckets = Array.from({ length: groups }, () => ({ files: [], ms: 0 }))
  for (const item of [...items].sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file))) {
    const target = buckets.reduce((a, b) => (b.ms < a.ms ? b : a))
    target.files.push(item.file)
    target.ms += item.ms
  }
  for (const b of buckets) {
    b.files.sort()
  }
  return buckets
}

function main () {
  const { e2e, unitCiMs, sources } = collectTimings()
  const files = specFiles()
  // a failed run's duration is not the cost of a passing one: a launch error
  // measures ~0s and a timeout measures the cap, so those specs are priced from
  // the estimate until a run measures them green
  const isMeasured = f => e2e.has(f) && !e2e.get(f).failed
  // a spec that skipped every test measured ~0s; letting those into the median
  // would price every unmeasured spec at almost nothing
  const perTest = files
    .filter(f => isMeasured(f) && e2e.get(f).duration > 0)
    .map(f => e2e.get(f).duration / Math.max(1, e2e.get(f).tests))
    .sort((a, b) => a - b)
  const fallbackPerTest = perTest.length
    ? perTest[Math.floor(perTest.length / 2)]
    : 45000
  const items = files.map(file => ({
    file,
    ms: isMeasured(file) ? e2e.get(file).duration : fallbackPerTest * testCount(file),
    measured: isMeasured(file)
  }))
  const buckets = partition(items, groupCount)

  // unit-ci has to land in a group even before anything has measured it, or a
  // fresh clone's manifest would silently drop the whole suite from CI
  const withUnitCi = !has('no-unit-ci')
  const unitCiCost = unitCiMs || UNIT_CI_FALLBACK_MS
  let unitCiGroup = null
  if (withUnitCi) {
    const pinned = Number(flag('unit-ci-group'))
    const target = pinned >= 1 && pinned <= groupCount
      ? buckets[pinned - 1]
      : buckets.reduce((a, b) => (b.ms < a.ms ? b : a))
    target.unitCiMs = unitCiCost
    target.ms += unitCiCost
    unitCiGroup = buckets.indexOf(target) + 1
  }

  const total = buckets.reduce((s, b) => s + b.ms, 0)
  const lines = [
    `[test-groups] ${files.length} specs, ${files.filter(isMeasured).length} measured, unmeasured estimated at ${(fallbackPerTest / 1000).toFixed(1)}s per test`,
    `[test-groups] timings from: ${sources.length ? sources.join(', ') : '(none, using fallback for everything)'}`
  ]
  buckets.forEach((b, i) => {
    lines.push(`  group ${i + 1}: ${b.files.length} files, ${(b.ms / 1000).toFixed(1)}s${b.unitCiMs ? ` (incl unit-ci ${(b.unitCiMs / 1000).toFixed(1)}s)` : ''}`)
  })
  lines.push(`[test-groups] total ${(total / 1000).toFixed(1)}s, spread ${((Math.max(...buckets.map(b => b.ms)) - Math.min(...buckets.map(b => b.ms))) / 1000).toFixed(1)}s`)
  const unmeasured = items.filter(i => !i.measured)
  if (unmeasured.length) {
    lines.push(`[test-groups] no timing yet for ${unmeasured.length} specs: ${unmeasured.map(i => i.file.replace('src/test/e2e/', '')).join(', ')}`)
  }
  const failedMeasured = files.filter(f => e2e.has(f) && e2e.get(f).failed)
  if (failedMeasured.length) {
    lines.push(`[test-groups] ${failedMeasured.length} measured specs failed, priced from the estimate: ${failedMeasured.map(f => f.replace('src/test/e2e/', '')).join(', ')}`)
  }
  console.log(lines.join('\n'))

  if (has('dry-run')) {
    buckets.forEach((b, i) => console.log(`\ngroup ${i + 1}:\n  ${b.files.map(f => f.replace('src/test/e2e/', '')).join('\n  ')}`))
    return
  }

  const manifest = {
    comment: 'Generated by src/build/bin/test-groups.js from recorded test timings. Do not edit by hand; run npm run test-regroup after a CI run.',
    generatedAt: new Date().toISOString(),
    sources,
    fallbackPerTestMs: Math.round(fallbackPerTest),
    unitCiGroup,
    unitCiMs: withUnitCi ? unitCiCost : 0,
    groups: buckets.map((b, i) => ({
      id: i + 1,
      estimatedMs: Math.round(b.ms),
      files: b.files
    }))
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`[test-groups] wrote ${rel(manifestPath)}`)
}

main()
