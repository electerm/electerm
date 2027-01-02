const { test, expect, _electron: electron } = require('@playwright/test')
const appOptions = require('./common/app-options')

test('quitting lists the sessions that are still connected', async () => {
  test.setTimeout(100000)
  const app = await electron.launch(appOptions)
  let closed = false
  app.on('close', () => { closed = true })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    const connected = id => page.waitForFunction(id => {
      const { store, refs } = window
      return store?.tabs.find(t => t.id === id)?.status === 'success' &&
        refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData
    }, id, { timeout: 60000 })
    const setStatus = (id, status) => page.evaluate(
      ({ id, status }) => window.store.updateTab(id, { status }), { id, status })
    const closeWindow = async () => {
      const win = await app.browserWindow(page)
      await win.evaluate(win => win.close())
    }
    const modal = page.locator('.custom-modal-wrap')
    const dialog = page.locator('dialog.custom-modal-wrap')
    const cancel = modal.locator('.custom-modal-cancel-btn')

    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId, null, { timeout: 60000 })
    const first = await page.evaluate(() => window.store.activeTabId)
    await connected(first)
    const second = await page.evaluate(() => window.store.addTab())
    await connected(second)
    await page.evaluate(async () => {
      window.store.setConfig({ confirmBeforeExit: true })
      await window.et.flushConfig()
    })

    await test.step('closing the window lists every connected tab, and Enter cancels', async () => {
      await page.evaluate(id => window.refs.get('term-' + id).term.focus(), second)
      await closeWindow()
      await expect(dialog.locator('li')).toHaveCount(2)
      await expect(cancel).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(modal).toHaveCount(0)
      await expect(page.locator('.tabs .tab')).toHaveCount(2)
    })

    await test.step('quitting the app leaves out a tab that is not connected', async () => {
      await setStatus(first, 'error')
      await app.evaluate(({ app }) => app.quit())
      await expect(dialog.locator('li')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(modal).toHaveCount(0)
    })

    await test.step('a running transfer counts, also in a disconnected tab', async () => {
      await page.locator('.session-current .fileManager.type-tab').click()
      await page.waitForFunction(id => window.refs.get('sftp-' + id), second)
      // Hold a download open without a server, driving the real transfer queue.
      await page.evaluate(id => {
        window.refs.get('sftp-' + id).sftp = {
          download ({ onData }) {
            onData(500000)
            return { destroy () {}, pause () {}, resume () {} }
          },
          destroy () {}
        }
        window.store.addTransferList([{
          id: 'held', tabId: id, typeFrom: 'remote', typeTo: 'local', fromPath: '/source', toPath: id + '-target', fromFile: { size: 1000000 }
        }])
      }, second)
      const transferring = () => page.evaluate(id => !!window.store.tabs.find(t => t.id === id).isTransporting, second)
      await expect.poll(transferring).toBe(true)
      await setStatus(second, 'error')
      await closeWindow()
      await expect(dialog.locator('li')).toHaveCount(1)
      await cancel.click()
      await expect(modal).toHaveCount(0)
      expect(await transferring()).toBe(true)
      await page.evaluate(() => { window.store.fileTransfers = [] })
      await expect.poll(transferring).toBe(false)
    })

    await test.step('with nothing connected it only asks, as before', async () => {
      await closeWindow()
      await expect(modal).toHaveCount(1)
      await expect(dialog).toHaveCount(0)
      await expect(modal.locator('.custom-modal-body')).toHaveCount(0)
      await cancel.click()
      await expect(modal).toHaveCount(0)
    })

    await test.step('confirming quits', async () => {
      await setStatus(first, 'success')
      await closeWindow()
      await expect(dialog.locator('li')).toHaveCount(1)
      await dialog.locator('.custom-modal-ok-btn').click()
      await expect.poll(() => closed, { timeout: 15000 }).toBe(true)
    })
  } finally {
    if (!closed) {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
      await app.close().catch(() => {})
    }
  }
})
