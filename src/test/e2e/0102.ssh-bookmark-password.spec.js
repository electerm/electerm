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

    const open = (id = 'save-password-test') => page.evaluate(id => window.store.onSelectBookmark(id), id)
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

    await page.evaluate(port => {
      window.store.addItem({
        id: 'prompt-for-account', type: 'ssh', host: '127.0.0.1', port, useSshAgent: false
      }, 'bookmarks')
    }, port)
    await page.evaluate(() => window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === 'prompt-for-account')))
    await page.locator('#ssh-form .bf-actions').getByText('Connect', { exact: true }).click()
    const prompted = await page.evaluate(() => window.store.activeTabId)
    const login = page.locator('.custom-modal-wrap').filter({ hasText: 'Username' })
    await login.getByRole('textbox').fill(TEST_USERNAME)
    await login.locator('button[type=submit]').click()
    const saveAccount = prompt.getByRole('checkbox', { name: new RegExp(TEST_USERNAME) })
    await expect(saveAccount).not.toBeChecked()
    await saveAccount.check()
    await prompt.locator('input[type=password]').fill(TEST_PASSWORD)
    await prompt.locator('button[type=submit]').click()
    await expect.poll(() => status(prompted), { timeout: 15000 }).toBe('success')
    expect(await page.evaluate(() => {
      const { username, password } = window.store.bookmarks.find(b => b.id === 'prompt-for-account')
      return { username, password }
    })).toEqual({ username: TEST_USERNAME, password: TEST_PASSWORD })
    const savedAccount = await page.evaluate(id => window.store.reloadTab(id).id, prompted)
    await expect.poll(() => status(savedAccount), { timeout: 15000 }).toBe('success')

    // Quick connect has no bookmark yet: checking the box saves one on success.
    const beforeQuick = await page.evaluate(() => window.store.bookmarks.length)
    const quickId = await page.evaluate(({ port, username }) => {
      const opts = window.store.parseQuickConnect(`ssh://${username}@127.0.0.1:${port}`)
      return window.store.addTab({ ...opts, useSshAgent: false, from: 'quickConnect' })
    }, { port, username: TEST_USERNAME })
    const quickCheckbox = prompt.getByRole('checkbox')
    await expect(quickCheckbox).toBeVisible()
    await expect(quickCheckbox).not.toBeChecked()
    await quickCheckbox.check()
    await prompt.locator('input[type=password]').fill(TEST_PASSWORD)
    await prompt.locator('button[type=submit]').click()
    await expect.poll(() => status(quickId), { timeout: 15000 }).toBe('success')
    await expect.poll(() => page.evaluate(() => window.store.bookmarks.length)).toBe(beforeQuick + 1)
    const quickSaved = await page.evaluate(quickId => {
      const bookmark = window.store.bookmarks[window.store.bookmarks.length - 1]
      const tab = window.store.tabs.find(t => t.id === quickId)
      return {
        bookmark,
        tab: { from: tab.from, srcId: tab.srcId, username: tab.username, password: tab.password },
        grouped: window.store.bookmarkGroups.find(g => g.id === 'default').bookmarkIds.includes(bookmark.id)
      }
    }, quickId)
    expect(quickSaved.bookmark).toMatchObject({
      type: 'ssh',
      host: '127.0.0.1',
      port,
      username: TEST_USERNAME,
      password: TEST_PASSWORD
    })
    expect(quickSaved.bookmark.title).toContain(`${TEST_USERNAME}@127.0.0.1:${port}`)
    expect(quickSaved.bookmark.from).toBeUndefined()
    expect(quickSaved.tab).toEqual({
      from: 'bookmarks',
      srcId: quickSaved.bookmark.id,
      username: TEST_USERNAME,
      password: TEST_PASSWORD
    })
    expect(quickSaved.grouped).toBe(true)
    const reopenedQuick = await open(quickSaved.bookmark.id)
    await expect.poll(() => status(reopenedQuick), { timeout: 15000 }).toBe('success')
    await expect(prompt).toHaveCount(0)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the copy menu hides a password that the copied value keeps', async () => {
  test.setTimeout(60000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-copy-bookmark-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    for (const type of ['spice', 'vnc']) {
      const password = `${type}?test%3Fpass`
      await page.evaluate(({ type, password }) => {
        const bookmark = { id: `copy-${type}`, type, host: 'example.com', port: 5930, password }
        window.store.addItem(bookmark, 'bookmarks')
        window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === bookmark.id))
      }, { type, password })
      await expect(page.locator(`#${type}-form`)).toBeVisible()
      const menu = page.locator('.bookmark-copy-menu:not(.ant-dropdown-hidden)')
      const copy = async name => {
        await page.locator('.bf-heading-actions').getByRole('button', { name: 'Copy' }).click()
        const item = menu.getByRole('menuitem').filter({ hasText: name })
        await expect(item).toBeVisible()
        const shown = await menu.evaluate(el => el.innerHTML)
        expect(shown).toContain('••••')
        expect(shown).not.toContain('test%3Fpass')
        expect(shown).not.toContain('test%253Fpass')
        await item.click()
        await expect(menu).toHaveCount(0)
        return page.evaluate(() => window.pre.readClipboard())
      }
      const link = await copy(`${type}://`)
      const parsed = await page.evaluate(link => window.store.parseQuickConnect(link), link)
      expect(parsed).toMatchObject({ type, host: 'example.com', port: 5930, password })
      expect(JSON.parse(await copy('JSON')).password).toBe(password)
    }
  } finally {
    await app?.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
