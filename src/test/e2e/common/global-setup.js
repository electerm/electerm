const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { ROOT_PREFIX } = require('./launch-options')

/**
 * One parent directory for every isolated root of this run. Playwright workers
 * are child processes of this one and inherit its env, so exporting the path is
 * enough for ./launch-options.js to find it — and unlike a marker file on disk it
 * cannot be overwritten by, or delete the roots of, a second run happening at the
 * same time.
 */
module.exports = async function globalSetup () {
  process.env.E2E_RUN_ROOT = mkdtempSync(join(tmpdir(), `${ROOT_PREFIX}run-`))
}
