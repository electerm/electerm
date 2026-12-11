/**
 * Environment keys a launch must not inherit from the process running the tests.
 *
 * The backend child env is assembled by src/app/server/child-process.js and
 * session-process.js with Object.assign(defaults, cleanEnv), so an inherited
 * value beats the port/token they picked: the launch would connect to the
 * developer's running instance (EADDRINUSE), fail frontend auth with the wrong
 * token, or bind the previous session's wsPort. requireAuth gates
 * dispatch-center on a token the test does not have, and ELECTRON_RUN_AS_NODE
 * (exported by every electerm terminal) would make the launched binary run as
 * plain node and never open a window at all.
 *
 * Shared by the e2e launch builder and the unit-ci runner so the two cannot
 * drift; it lives here, outside e2e/, because unit-ci must not need Playwright.
 */
module.exports = [
  'electermPort',
  'electermHost',
  'tokenElecterm',
  'requireAuth',
  'wsPort',
  'type',
  'ELECTRON_RUN_AS_NODE'
]
