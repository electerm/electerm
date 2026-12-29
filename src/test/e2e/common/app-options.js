/**
 * Electron launch options for e2e specs, isolated per test.
 *
 * The export stays a plain { env, args } object so `electron.launch(appOptions)`
 * and `{ ...appOptions, env: { ...appOptions.env, ... } }` keep working, but the
 * two properties are getters: they resolve the root of the *currently running
 * test*, so every read inside one test agrees on the same root while the next
 * test gets a completely fresh one.
 *
 * See ./launch-options.js for what the isolation actually covers.
 */
const { currentTestOptions } = require('./launch-options')

module.exports = {
  get env () {
    return currentTestOptions().env
  },
  get args () {
    return currentTestOptions().args
  }
}
