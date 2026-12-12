/**
 * Playwright reporter that records how long every e2e test and spec file took.
 *
 * The four CI jobs (test1..test4) should finish at roughly the same time, so
 * they have to be partitioned by measured cost rather than by file name prefix.
 * This writes the measurements the partitioner reads.
 *
 * JSON goes to E2E_TIMING_FILE (default test-timings/e2e-timing.json). A
 * slowest-first table is printed at the end so the CI log carries the numbers
 * even when the JSON artifact is not downloaded.
 *
 * Not test-results/: Playwright empties its outputDir when a run starts, which
 * would delete the previous group's measurements and the unit-ci ones.
 */
const { mkdirSync, writeFileSync } = require('node:fs')
const { dirname, relative, resolve } = require('node:path')
const { playwrightSelectsTests } = require('../common/partial-run')

const cwd = process.cwd()
const rel = file => (file ? relative(cwd, file).split('\\').join('/') : '')
const seconds = ms => (ms / 1000).toFixed(2) + 's'

class PlaywrightTimingReporter {
  constructor (options = {}) {
    this.out = resolve(cwd, options.outputFile || process.env.E2E_TIMING_FILE || 'test-timings/e2e-timing.json')
    this.top = Number(options.top || process.env.E2E_TIMING_TOP || 25)
    this.tests = []
    this.started = Date.now()
  }

  printsToStdio () {
    return true
  }

  onBegin (config, suite) {
    this.project = config.projects[0]?.name || ''
    this.planned = suite.allTests().length
  }

  onTestEnd (test, result) {
    const file = rel(test.location.file)
    this.tests.push({
      file,
      title: test.titlePath().slice(1).join(' › '),
      status: result.status,
      duration: result.duration,
      retry: result.retry,
      line: test.location.line
    })
    const mark = result.status === 'passed' ? 'ok' : result.status
    process.stdout.write(`[timing] ${seconds(result.duration).padStart(9)}  ${mark.padEnd(9)} ${file} › ${test.title}\n`)
  }

  onEnd (result) {
    const files = new Map()
    for (const t of this.tests) {
      const prev = files.get(t.file) || { file: t.file, duration: 0, tests: 0, failed: 0 }
      // every attempt counts: a retry is real time the job spends
      prev.duration += t.duration
      prev.tests += 1
      if (t.status !== 'passed' && t.status !== 'skipped') {
        prev.failed += 1
      }
      files.set(t.file, prev)
    }
    const perFile = [...files.values()].sort((a, b) => b.duration - a.duration)
    const report = {
      kind: 'e2e',
      group: process.env.E2E_GROUP || '',
      // a run that selected only some of a spec's tests (--grep, --shard,
      // file:line) does not measure its cost, however it was invoked
      partial: process.env.E2E_TIMING_PARTIAL === '1' || playwrightSelectsTests(process.argv),
      startedAt: new Date(this.started).toISOString(),
      wallMs: Date.now() - this.started,
      totalMs: perFile.reduce((sum, f) => sum + f.duration, 0),
      status: result.status,
      planned: this.planned,
      files: perFile,
      tests: this.tests
    }
    mkdirSync(dirname(this.out), { recursive: true })
    writeFileSync(this.out, JSON.stringify(report, null, 2))

    const lines = [
      '',
      `[e2e timing] group ${report.group || '(none)'}: ${perFile.length} files, ${seconds(report.totalMs)} summed, wall ${seconds(report.wallMs)}, ${result.status}`,
      `[e2e timing] wrote ${rel(this.out)}`
    ]
    for (const f of perFile.slice(0, this.top)) {
      lines.push(`  ${seconds(f.duration).padStart(9)}  ${f.file}${f.failed ? `  (${f.failed} failed)` : ''}`)
    }
    process.stdout.write(lines.join('\n') + '\n')
  }
}

module.exports = PlaywrightTimingReporter
