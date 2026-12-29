const { resolve } = require('node:path')
const { defineConfig } = require('@playwright/test')
const { workerEnvironment } = require('./common/worker-fixture')

const env = process.env
if (env.E2E_WORKERS && env.TEST_PARALLEL_INDEX !== undefined) {
  Object.assign(env, require('./common/env'), workerEnvironment(env))
}

module.exports = defineConfig({
  testDir: __dirname,
  outputDir: resolve(__dirname, '../../../test-results'),
  fullyParallel: false,
  // Different files can run together. Preserve file-scoped hooks and ordering.
  workers: Number(env.E2E_WORKERS || 1),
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
