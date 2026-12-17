const { _electron: electron, test: it, expect } = require('@playwright/test')
const delay = require('./common/wait')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const fs = require('node:fs')
const { join } = require('node:path')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

it('should respect default split view setting when creating new tabs', async () => {
  const electronApp = await electron.launch(appOptions)
  const client = await electronApp.firstWindow()
  extendClient(client, electronApp)
  await delay(3500)

  // Check initial state (split view off by default)
  const terminalSection = client.locator('.session-current .term-wrap')
  const sftpSection = client.locator('.session-current .sftp-section')

  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeHidden()

  // Change default split view setting to true
  await client.evaluate(() => {
    window.store._config.sshSftpSplitView = true
  })
  await delay(500)

  // Create new tab
  await client.click('.tabs-add-btn')
  await delay(500)
  await client.click('.add-menu-wrap .context-item:has-text("New tab")')
  await client.click('.tabs .tabs-add-btn')
  await delay(1000)

  // New tab should open with split view enabled
  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeVisible()

  // Change setting back to false
  await client.evaluate(() => {
    window.store._config.sshSftpSplitView = false
  })
  await delay(500)

  // Create another new tab
  await client.click('.tabs-add-btn')
  await delay(500)
  await client.click('.add-menu-wrap .context-item:has-text("New tab")')
  await client.click('.tabs .tabs-add-btn')
  await delay(1000)

  // New tab should open with split view disabled
  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeHidden()

  await electronApp.close().catch(console.log)
})

it('copies terminal selections after saving a remote file in split view', async () => {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'sftp-'))
  const file = join(rootDir, 'sample.txt')
  fs.writeFileSync(file, 'original')
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store._config.copyWhenSelect = true
      store.addItem({
        id: 'split-ssh', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('split-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    await page.locator('.session-current .file-list.remote .sftp-item[title="sample.txt"]').dblclick()
    const editor = page.locator('.simple-editor-edit textarea')
    await expect(editor).toHaveValue('original')
    await editor.fill('edited')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor).toBeHidden()
    expect(fs.readFileSync(file, 'utf8')).toBe('edited')

    // Select the SSH fixture's greeting without overwriting the system clipboard.
    const copied = await page.evaluate(() => {
      const pane = window.refs.get('term-' + window.store.activeTabId)
      let text = ''
      pane.copyToClipboard = value => { text = value }
      pane.term.select(0, 0, 'Welcome'.length)
      return text
    })
    expect(copied).toBe('Welcome')
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

it('switches split positions without replacing the SSH terminal and restores the layout', async () => {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'split-'))
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.setViewportSize({ width: 1280, height: 880 })
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store.addItem({
        id: 'layout-ssh', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('layout-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    const session = page.locator('.session-current')
    const local = session.locator('.sftp-local-section')
    const remote = session.locator('.sftp-remote-section')
    const terminal = session.locator('.term-wrap').first()
    const divider = session.locator('.session-divider')
    const menu = page.locator('.session-split-options:visible')
    await expect(remote).toBeVisible()
    await expect(local).toBeVisible()
    await expect(terminal).toBeVisible()
    const original = await terminal.elementHandle()
    await session.locator('.session-more-toggle').click()
    for (const [position, axis, sign] of [['left', 'x', -1], ['bottom', 'y', 1], ['top', 'y', -1], ['right', 'x', 1]]) {
      await menu.locator('.split-preview.' + position).click()
      await expect.poll(async () => {
        const term = await terminal.boundingBox()
        const files = await remote.boundingBox()
        return Math.sign(term[axis] - files[axis])
      }).toBe(sign)
      await expect.poll(() => remote.evaluate(el => {
        const wrap = el.closest('.sftp-wrap').getBoundingClientRect()
        return Math.abs(wrap.right - el.getBoundingClientRect().right)
      })).toBeLessThan(1)
    }
    expect(await original.evaluate(el => el.isConnected)).toBe(true)
    await menu.getByRole('checkbox').check()
    await expect(local).toBeHidden()
    await expect(remote).toBeVisible()
    await session.locator('.session-more-toggle').click()
    const rect = await divider.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width / 2 + 48, rect.y + rect.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await divider.boundingBox()).x).toBeCloseTo(rect.x + 48, 0)

    const firstTab = await page.evaluate(() => window.store.activeTabId)
    await page.evaluate(() => window.store.onSelectBookmark('layout-ssh'))
    await page.waitForFunction(id => window.store.activeTabId !== id, firstTab)
    await expect(remote).toBeVisible()
    await expect(local).toBeHidden()
    await expect.poll(async () => (await divider.boundingBox()).x).toBeCloseTo(rect.x + 48, 0)
    expect((await terminal.boundingBox()).x).toBeGreaterThan((await remote.boundingBox()).x)

    await session.locator('.session-more-toggle').click()
    await menu.getByRole('checkbox').uncheck()
    await expect(local).toBeVisible()
    await menu.locator('label:has(input[value=auto])').click()
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal')
    await page.setViewportSize({ width: 1500, height: 720 })
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical')
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})
