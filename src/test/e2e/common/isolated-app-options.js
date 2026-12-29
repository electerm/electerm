const { buildLaunchOptions } = require('./launch-options')

/**
 * Launch options rooted at a directory the spec owns.
 *
 * Same isolation as ./app-options.js, but the root is the caller's instead of
 * the current test's. Specs use this when they need to name the root themselves
 * -- to relaunch against it, to seed extra rows into its database, or to point
 * an in-process SSH fixture's jail at it.
 */
function isolatedAppOptions (root) {
  return buildLaunchOptions({ root })
}

module.exports = { isolatedAppOptions }
