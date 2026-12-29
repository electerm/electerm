/**
 * Per-launch isolation for the opt-in local WebGL lifecycle E2E.
 *
 * 004.webgl-lifecycle.spec.js launches the app twice inside one test, and each
 * launch needs its own data root and Chromium profile: a profile still held by
 * an app whose close failed would make the second launch fail for a reason that
 * looks like an app bug. So this is one root per *launch*, where ./app-options.js
 * gives one root per *test*.
 *
 * The isolation itself (DATA_PATH, HOME, the seeded allowMultiInstance row, the
 * stripped instance env) comes from ./launch-options.js, which every e2e launch
 * shares. Only the root's ownership and lifetime are specific to this helper.
 */
const { mkdtempSync, rmSync, existsSync } = require('fs')
const { dirname, join, resolve } = require('path')
const { buildLaunchOptions, baseDir } = require('./launch-options')

const ROOT_PREFIX = 'electerm-webgl-e2e-'
const ownedRoots = new Set()

/**
 * Launch options for one Electron launch, with the GPU left enabled.
 *
 * @returns {{ env: object, args: string[] }} a fresh, independent options
 *   object; nothing shared is mutated.
 */
function createWebglLaunchOptions () {
  // under the run base, so a root left behind by a failed launch is still
  // collected when the run ends
  const root = mkdtempSync(join(baseDir(), ROOT_PREFIX))
  ownedRoots.add(root)
  return buildLaunchOptions({ root, gpu: true })
}

/**
 * Remove the temp root created for `options`.
 *
 * Call this only after the app that used the root has exited: the profile and
 * database belong to it while it runs. Returns false when there is nothing to
 * remove -- unknown options, a directory this module did not create, a second
 * call for the same root, or a removal the filesystem refused. A false return
 * means the developer's data was not touched.
 *
 * A `electron.launch()` that throws leaves its root behind on purpose: launch
 * can fail after the app process has started, and deleting a profile a live app
 * still has open is worse than a stray directory the run teardown collects.
 *
 * @param {{ env?: { DATA_PATH?: string } }} options
 * @returns {boolean} true when this call removed a root it owned
 */
function cleanupWebglLaunchOptions (options) {
  const dataPath = options?.env?.DATA_PATH
  if (typeof dataPath !== 'string' || !dataPath) {
    return false
  }
  const root = dirname(resolve(dataPath))
  if (!ownedRoots.has(root)) {
    return false
  }
  ownedRoots.delete(root)
  if (!existsSync(root)) {
    return true
  }
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 2 })
  } catch (_) {
    return false
  }
  return !existsSync(root)
}

module.exports = {
  ROOT_PREFIX,
  createWebglLaunchOptions,
  cleanupWebglLaunchOptions
}
