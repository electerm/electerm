const { _electron: electron, test, expect } = require('@playwright/test')
const { pbkdf2Sync, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { userConfigId } = require('../../app/common/constants')
const defaultUserName = require('../../app/common/default-user-name')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('running instances share password changes, removal and setup on the same data profile', async () => {
  test.setTimeout(90000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-shared-password-'))
  const options = isolatedAppOptions(root)
  const db = new DatabaseSync(path.join(options.env.DATA_PATH, 'users', defaultUserName, 'electerm_data.db'))
  try {
    // Existing installations start with the verifier in the userConfig row.
    const salt = randomBytes(16).toString('hex')
    const hashedPassword = pbkdf2Sync('old-password', salt, 1000, 64, 'sha512').toString('hex')
    db.prepare('INSERT INTO data (_id, data) VALUES (?, ?)').run(userConfigId, JSON.stringify({ salt, hashedPassword, allowMultiInstance: true }))
  } finally {
    db.close()
  }
  const apps = []
  async function launch () {
    const app = await electron.launch(options)
    apps.push(app)
    return app.firstWindow()
  }
  async function login (page, password) {
    const input = page.locator('.login-wrap input')
    await expect(input).toBeVisible()
    await input.fill(password)
    await input.press('Enter')
    await page.waitForFunction(() => window.store?.configLoaded && window.et.commonWs?.connected)
  }
  async function changePassword (page, password) {
    expect(await page.evaluate(p => window.pre.runGlobalAsync('setPassword', p), password)).toBe(true)
  }
  try {
    const first = await launch()
    await login(first, 'old-password')
    const second = await launch()
    await login(second, 'old-password')
    await changePassword(first, 'new-password')
    await second.reload()
    await expect(second.locator('.login-wrap input')).toBeVisible()
    expect(await second.evaluate(() => window.pre.runGlobalAsync('checkPassword', 'old-password'))).toBe(false)
    await login(second, 'new-password')

    await changePassword(second, '')
    await first.reload()
    await first.waitForFunction(() => window.store?.configLoaded && window.et.commonWs?.connected)
    await expect(first.locator('.login-wrap input')).toHaveCount(0)
    await changePassword(first, 'enabled-again')
    await second.reload()
    await login(second, 'enabled-again')

    // A damaged profile backup must still let the preload finish and present
    // a locked login screen in a process that has already read this verifier.
    fs.writeFileSync(path.join(options.env.DATA_PATH, 'users', defaultUserName, 'desktop-password.enc'), 'incomplete')
    await second.reload()
    await expect(second.locator('.login-wrap input')).toBeVisible()
    expect(await second.evaluate(() => window.pre.runGlobalAsync('checkPassword', 'enabled-again'))).toBe(false)
  } finally {
    for (const app of apps.reverse()) await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
