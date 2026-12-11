/**
 * node:test reporter that records how long every test and every spec file took.
 *
 * The built-in reporters print durations inline but offer no per-file total,
 * which is what the e2e/unit-ci group split needs: the four CI jobs should
 * finish at roughly the same time, so they have to be partitioned by measured
 * cost, not by file name prefix or file count.
 *
 * Writes JSON to UNIT_CI_TIMING_FILE (default test-timings/unit-ci-timing.json)
 * and prints a slowest-first table. Yield nothing: the primary reporter owns
 * the console output.
 */
const { mkdirSync, writeFileSync, readdirSync } = require('node:fs')
const { dirname, relative, resolve } = require('node:path')
const { nodeSelectsTests } = require('../common/partial-run')

const cwd = process.cwd()
const rel = file => (file ? relative(cwd, file).split('\\').join('/') : '')

module.exports = async function * nodeTimingReporter (source) {
  const files = new Map()
  const tests = []
  const started = Date.now()

  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') {
      continue
    }
    const file = rel(data.file)
    const duration = data.details?.duration_ms || 0
    const entry = {
      file,
      name: data.name,
      nesting: data.nesting,
      type: data.details?.type || 'test',
      status: type === 'test:pass' ? 'passed' : 'failed',
      duration
    }
    tests.push(entry)
    const prev = files.get(file) || { file, duration: 0, tests: 0, failed: 0 }
    // nesting 0 is a top-level test or describe suite; its duration already
    // covers its children, so summing only those gives the file's own cost
    // without double counting.
    if (data.nesting === 0) {
      prev.duration += duration
    }
    // a suite is not a test, and a failing child fails its parent suite too
    if (entry.type !== 'suite') {
      prev.tests += 1
      if (entry.status === 'failed') {
        prev.failed += 1
      }
    }
    files.set(file, prev)
  }

  const perFile = [...files.values()].sort((a, b) => b.duration - a.duration)
  // the partitioner prices the whole unit-ci job from this report's wall clock,
  // so a run covering less than the suite must not claim to be the suite
  const suiteFiles = readdirSync(resolve(cwd, 'src/test/unit-ci'))
    .filter(f => f.endsWith('.spec.js')).length
  const report = {
    kind: 'unit-ci',
    partial: files.size < suiteFiles || nodeSelectsTests(process.argv),
    startedAt: new Date(started).toISOString(),
    wallMs: Date.now() - started,
    totalMs: perFile.reduce((sum, f) => sum + f.duration, 0),
    files: perFile,
    tests
  }
  const out = resolve(cwd, process.env.UNIT_CI_TIMING_FILE || 'test-timings/unit-ci-timing.json')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(report, null, 2))

  // run-unit-ci.js merges every file's report and prints one table; a per-file
  // table here would just bury it
  if (process.env.UNIT_CI_ROOT) {
    return
  }

  const lines = [
    '',
    `[unit-ci timing] ${perFile.length} files, ${(report.totalMs / 1000).toFixed(1)}s total, wall ${(report.wallMs / 1000).toFixed(1)}s`,
    `[unit-ci timing] wrote ${rel(out)}`
  ]
  for (const f of perFile.slice(0, Number(process.env.UNIT_CI_TIMING_TOP || 20))) {
    lines.push(`  ${(f.duration / 1000).toFixed(2).padStart(8)}s  ${f.file}${f.failed ? `  (${f.failed} failed)` : ''}`)
  }
  process.stderr.write(lines.join('\n') + '\n')
}
