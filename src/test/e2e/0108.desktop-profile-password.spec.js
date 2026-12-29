const { _electron: electron, test, expect } = require('@playwright/test')
const { pbkdf2Sync, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { userConfigId } = require('../../app/common/constants')
const defaultUserName = require('../../app/common/default-user-name')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('windows share password changes and recover a damaged profile verifier', async () => {
  test.setTimeout(120000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-shared-password-'))
  const options = isolatedAppOptions(root)
  const db = new DatabaseSync(path.join(options.env.DATA_PATH, 'users', defaultUserName, 'electerm_data.db'))
  try {
    // Existing installations start with the verifier in the userConfig row.
    const salt = randomBytes(16).toString('hex')
    const hashedPassword = pbkdf2Sync('old-password', salt, 1000, 64, 'sha512').toString('hex')
    db.prepare('INSERT INTO data (_id, data) VALUES (?, ?)').run(userConfigId, JSON.stringify({
      salt, hashedPassword, theme: 'defaultLight'
    }))
  } finally {
    db.close()
  }
  const apps = []
  const verifierFile = path.join(options.env.DATA_PATH, 'users', defaultUserName, 'desktop-password.enc')
  async function launch (...args) {
    const app = await electron.launch({ ...options, args: [...options.args, ...args] })
    apps.push(app)
    return app.firstWindow()
  }
  async function closeApps () {
    while (apps.length) await apps.pop().close()
  }
  async function expectUnlocked (page) {
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await expect(page.locator('.login-wrap input')).toHaveCount(0)
  }
  async function login (page, password) {
    const input = page.locator('.login-wrap input')
    await expect(input).toBeVisible()
    await input.fill(password)
    await input.press('Enter')
    await expectUnlocked(page)
  }
  async function changePassword (page, password) {
    expect(await page.evaluate(p => window.pre.runGlobalAsync('setPassword', p), password)).toBe(true)
  }
  async function expectRecovery (page) {
    const alert = page.locator('.login-wrap [role="alert"]')
    await expect(alert).toContainText(verifierFile)
    // Recovery instructions have their own contrast even for a low-contrast theme.
    await expect(page.locator('.login-wrap')).toHaveCSS('background-color', 'rgb(237, 237, 237)')
    await expect(alert).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(alert).toHaveCSS('color', 'rgb(34, 34, 34)')
    await expect(alert).toContainText('--reset-app-password')
    for (const password of ['old-password', 'enabled-again', '']) {
      expect(await page.evaluate(p => window.pre.runGlobalAsync('checkPassword', p), password)).toBe(false)
    }
  }
  try {
    const first = await launch()
    // Check the original BrowserWindow color while the login screen still
    // prevents the main UI's opacity effect from recoloring the window.
    await expect(first.locator('.login-wrap')).toBeVisible()
    const win = await apps[0].browserWindow(first)
    expect(await win.evaluate(w => w.getBackgroundColor().toLowerCase())).toBe('#ededed')
    await first.evaluate(() => window.localStorage.setItem('local-addr-bookmark-keys',
      JSON.stringify([{ id: 'old', host: '', addr: '/home/old' }])))
    // A second launch must hand off to the existing profile owner. It
    // cannot recover a password or bypass the new document's login.
    const opened = apps[0].waitForEvent('window')
    // NODE_TEST disables CLI parsing. Let the secondary process parse the flags.
    const child = spawn(require('electron'), [...options.args, '--new-window', '--reset-app-password'], {
      env: { ...options.env, NODE_TEST: '' }, stdio: 'ignore', windowsHide: true
    })
    const [second, [exitCode]] = await Promise.all([opened, once(child, 'exit')])
    expect(exitCode).toBe(0)
    await expect(second.locator('.login-wrap input')).toBeVisible()
    await expect(second.evaluate(() => window.pre.runGlobalAsync('readProfile', 'bookmarks'))).rejects.toThrow('auth required')
    await expect(second.evaluate(() => window.pre.runGlobalAsync('windowStorage'))).rejects.toThrow('auth required')
    await expect(second.evaluate(() => window.pre.runGlobalAsync('dbAction', 'bookmarks', 'find', {}))).rejects.toThrow('auth required')
    await expect(second.evaluate(() => window.pre.runGlobalAsync('initCommandLine'))).rejects.toThrow('auth required')
    await login(first, 'old-password')
    expect(await first.evaluate(() => window.store.addressBookmarksLocal.map(item => item.id))).toEqual(['old'])
    await first.evaluate(() => window.store.delAddressBookmark({ id: 'old' }))
    await expect.poll(() => first.evaluate(() => window.pre.runGlobalAsync('dbAction', 'addressBookmarksLocal', 'find', {}))).toEqual([])
    await first.evaluate(() => window.store.setConfig({ scrollback: 4567 }))
    await login(second, 'old-password')
    expect(await second.evaluate(() => window.store.addressBookmarksLocal)).toEqual([])
    expect(await second.evaluate(() => window.store.config.scrollback)).toBe(4567)
    await changePassword(first, 'new-password')
    await second.reload()
    await expect(second.locator('.login-wrap input')).toBeVisible()
    expect(await second.evaluate(() => window.pre.runGlobalAsync('checkPassword', 'old-password'))).toBe(false)
    await login(second, 'new-password')

    await changePassword(second, '')
    await first.reload()
    await expectUnlocked(first)
    await changePassword(first, 'enabled-again')
    await second.reload()
    await login(second, 'enabled-again')

    const backup = fs.readFileSync(verifierFile)
    for (const damaged of ['incomplete', '{"salt":"short","hashedPassword":"short"}', 'v2:safe:invalid-data']) {
      fs.writeFileSync(verifierFile, damaged)
      await second.reload()
      await expectRecovery(second)
    }
    fs.writeFileSync(verifierFile, backup)
    await second.reload()
    await login(second, 'enabled-again')

    fs.unlinkSync(verifierFile)
    await second.reload()
    await expectRecovery(second)
    await closeApps()
    await expectRecovery(await launch())
    await closeApps()

    const recovered = await launch('--reset-app-password')
    await expectUnlocked(recovered)
    await changePassword(recovered, 'recovered-password')
    await closeApps()
    // The recovery flag only applies when the verifier is unreadable.
    await login(await launch('--reset-app-password'), 'recovered-password')
  } finally {
    await closeApps()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
})
