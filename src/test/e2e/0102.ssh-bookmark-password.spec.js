const { _electron: electron, expect, test } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  HOST_KEY_PUBLIC, TEST_USERNAME, TEST_PASSWORD, startTestSshServer, stopTestSshServer
} = require('../integration/lib/ssh-test-server')

test('a saved SSH bookmark reuses only a password the user opted to save after login', async () => {
  test.setTimeout(120000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-save-ssh-password-'))
  const options = isolatedAppOptions(root)
  const server = await startTestSshServer({ port: 0, rootDir: root })
  const { port } = server.address()
  let app
  try {
    const sshDir = path.join(options.env.HOME, '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    fs.writeFileSync(path.join(sshDir, 'known_hosts'), `[127.0.0.1]:${port} ${HOST_KEY_PUBLIC}\n`)
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(({ port, username }) => {
      window.store.addItem({
        id: 'save-password-test', type: 'ssh', host: '127.0.0.1', port, username, useSshAgent: false
      }, 'bookmarks')
    }, { port, username: TEST_USERNAME })

    const open = () => page.evaluate(() => window.store.onSelectBookmark('save-password-test'))
    const saved = () => page.evaluate(() => window.store.bookmarks.find(b => b.id === 'save-password-test').password || '')
    const status = id => page.evaluate(id => window.store.tabs.find(t => t.id === id)?.status, id)
    const prompt = page.locator('.custom-modal-wrap').filter({ has: page.locator('input[type=password]') })
    for (const [password, optIn, expected] of [
      ['incorrect', true, 'error'],
      [TEST_PASSWORD, false, 'success'],
      [TEST_PASSWORD, true, 'success']
    ]) {
      const id = await open()
      const checkbox = prompt.getByRole('checkbox')
      await expect(checkbox).toBeVisible()
      await expect(checkbox).not.toBeChecked()
      if (optIn) await checkbox.check()
      await prompt.locator('input[type=password]').fill(password)
      expect(await saved()).toBe('')
      await prompt.locator('button[type=submit]').click()
      await expect.poll(() => status(id), { timeout: 15000 }).toBe(expected)
      expect(await saved()).toBe(optIn && expected === 'success' ? TEST_PASSWORD : '')
    }
    const reopened = await open()
    await expect.poll(() => status(reopened), { timeout: 15000 }).toBe('success')
    await expect(prompt).toHaveCount(0)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
    fs.rmSync(root, { recursive: true, force: true })
  }
})
