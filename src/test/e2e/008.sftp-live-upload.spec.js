const { test, expect, _electron: electron } = require('@playwright/test')
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash, randomFillSync } = require('node:crypto')
const appOptions = require('./common/app-options')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

async function digest (file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

test('a real SFTP drop shows the live upload in the footer and reopened panel', async () => {
  test.setTimeout(90000)
  const { HOME, TEMP } = appOptions.env
  const rootDir = fs.mkdtempSync(join(TEMP, 'sftp-upload-'))
  const name = 'live-upload.bin'
  const source = join(HOME, name)
  const target = join(rootDir, name)
  fs.writeFileSync(join(rootDir, 'drop-here.txt'), 'target')
  // Repeated bytes compress enough to finish before the first progress sample.
  const block = Buffer.alloc(1024 * 1024)
  for (let i = 0; i < 128; i++) fs.appendFileSync(source, randomFillSync(block))
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1370, height: 890 })
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId && !window.store.initLoadingData)
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store.addItem({
        id: 'upload-ssh', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('upload-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    const session = page.locator('.session-current')
    const dest = session.locator('.file-list.remote .sftp-item[title="drop-here.txt"]')
    await dest.waitFor()
    await session.locator('.file-list.local .sftp-item[title="live-upload.bin"]').dragTo(dest)
    const footer = page.locator('.transfer-footer button').first()
    const panel = page.locator('.transfer-list-card:visible')
    const row = panel.locator('.sftp-transport')
    await expect(footer.locator('b')).toHaveText('1')
    await expect(row).toContainText(name)
    await panel.locator('.transfer-modal-close').click()
    await expect(panel).toHaveCount(0)
    await footer.click()
    await expect(panel.getByRole('tab').first().locator('b')).toHaveText('1')
    await expect(row).toContainText(name)
    await expect(row.locator('.transfer-stats strong')).toHaveText(/^[1-9]\d?%$/, { timeout: 15000 })
    await expect(footer.locator('.transfer-progress')).toHaveText(/^[1-9]\d?%$/, { timeout: 15000 })
    await expect(footer.locator('b')).toHaveText('0', { timeout: 60000 })
    await expect(panel.locator('.upload-result')).toContainText('100%')
    expect(await digest(target)).toBe(await digest(source))
  } finally {
    await app?.close()
    await stopTestSshServer(server)
    fs.rmSync(source, { force: true })
    fs.rmSync(target, { force: true })
  }
})
