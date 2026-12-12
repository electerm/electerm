const { rmSync } = require('node:fs')
const { basename } = require('node:path')
const { ROOT_PREFIX } = require('./launch-options')

/**
 * Remove every isolated root this run created. Each one holds a full electerm
 * data dir and Chromium profile, so leaving them behind fills the temp dir with
 * hundreds of megabytes per run. E2E_KEEP_ROOTS=1 keeps them for debugging.
 */
module.exports = async function globalTeardown () {
  const base = process.env.E2E_RUN_ROOT
  // only ever a directory this suite created, never a path that merely mentions
  // the prefix somewhere above it
  if (!base || !basename(base).startsWith(ROOT_PREFIX)) {
    return
  }
  if (process.env.E2E_KEEP_ROOTS === '1') {
    console.log(`[e2e] keeping isolated roots in ${base}`)
    return
  }
  rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}
