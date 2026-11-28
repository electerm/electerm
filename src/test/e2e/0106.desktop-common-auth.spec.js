const { _electron: electron, test, expect } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('a password-protected desktop unlocks common IPC after relaunch', async () => {
  test.setTimeout(90000)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-common-auth-'))
  const home = path.join(dir, 'home')
  const options = isolatedAppOptions(dir)
  const launch = () => electron.launch(options)
  let app
  try {
    app = await launch()
    let page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    expect(await page.evaluate(() => window.pre.runGlobalAsync('setPassword', 'fixture-password'))).toBe(true)
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    const password = page.locator('.login-wrap input')
    await expect(password).toBeVisible()
    await page.waitForFunction(() => window.et?.globs?.config?.tokenElecterm)
    expect(await page.evaluate(() => window.et.globs.config.requireAuth)).toBe(true)
    const error = await page.evaluate(async () => {
      try {
        await window.et.openCommonChannel(window.et.globs.config.tokenElecterm)
      } catch (err) {
        return err.message
      }
    })
    expect(error).toMatch(/auth required/)
    await password.fill('fixture-password')
    await password.press('Enter')
    await page.waitForFunction(() => window.store?.configLoaded && window.et.commonWs?.connected)
    const stat = await page.evaluate(dir => window.wsFetch({ action: 'fs', func: 'statCustom', args: [dir] }), home)
    expect(stat.isD).toBe(true)
  } finally {
    await app?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
