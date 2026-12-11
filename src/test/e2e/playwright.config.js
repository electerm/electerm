const { resolve } = require('node:path')
const { defineConfig } = require('@playwright/test')

/**
 * The e2e suite runs one Electron app at a time: the specs drive a real window
 * and a real SSH account, so parallel workers would fight over both. Grouping
 * across CI jobs (./groups.json) is what buys wall time instead.
 *
 * Paths are anchored to this file, not to the working directory, so the config
 * can live with the specs instead of in the repo root.
 */
module.exports = defineConfig({
  testDir: __dirname,
  outputDir: resolve(__dirname, '../../../test-results'),
  fullyParallel: false,
  workers: 1,
  // Every test now cold-starts Electron from its own fresh profile, which alone
  // can take longer than Playwright's 30s default. Specs that need more still
  // override this with their own test.setTimeout.
  timeout: 120000,
  forbidOnly: !!process.env.CI,
  globalSetup: './common/global-setup.js',
  globalTeardown: './common/global-teardown.js',
  reporter: [
    ['list'],
    ['../reporters/playwright-timing.js']
  ]
})
