const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('terminal search follows the toolbar when Quick Commands is pinned', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.searchAddon, null, { timeout: 60000 })
    await page.evaluate(() => {
      window.store.moveQuickCommandsToRightPanel()
      window.store.setRightPanelPinned(true)
    })
    await expect(page.locator('.qm-panel-in-right-panel')).toBeVisible()
    const button = page.locator('.session-current .term-controls .anticon-search')
    const search = page.locator('.term-search-wrap')
    await button.click()
    await expect(search.locator('input')).toBeFocused()

    for (const width of [240, 360]) {
      await page.evaluate(w => window.store.setRightSidePanelWidth(w), width)
      const panel = page.locator('.right-side-panel')
      await expect(panel).toHaveCSS('width', width + 'px')
      const icon = await button.boundingBox()
      const box = await search.boundingBox()
      expect(box.y).toBeGreaterThanOrEqual(icon.y + icon.height)
      expect(box.y).toBeLessThanOrEqual(icon.y + icon.height + 16)
      expect(box.x).toBeLessThanOrEqual(icon.x)
      expect(box.x + box.width).toBeGreaterThanOrEqual(icon.x + icon.width)
      expect(box.x + box.width).toBeLessThanOrEqual((await panel.boundingBox()).x)
    }
    // The terminal ref is registered in its constructor, before initTerminal
    // creates the xterm instance, so a remount leaves a window with no .term.
    await page.waitForFunction(() => window.refs.get('term-' + window.store.activeTabId)?.term)
    await page.evaluate(() => window.refs.get('term-' + window.store.activeTabId).term.writeln('searchable marker'))
    await search.locator('input').fill('searchable marker')
    await expect(search).toContainText('(1/1)')

    const win = await app.browserWindow(page)
    await win.evaluate(w => {
      w.unmaximize()
      w.setContentSize(960, 700)
    })
    await page.evaluate(() => {
      window.store.setLayout('c3')
      window.store.setRightSidePanelWidth(400)
    })
    await expect(page.locator('.right-side-panel')).toHaveCSS('width', '400px')
    const next = search.locator('.anticon-arrow-right')
    const close = search.locator('.anticon-close-circle')
    await expect(next).toBeInViewport({ ratio: 1 })
    await expect(close).toBeInViewport({ ratio: 1 })
    await next.click()
    await close.click()
    await expect(search).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('clicking another terminal keeps keyboard focus there while search is open', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    // A fresh profile per test makes the first start slower than the default 30s
    // action cap, and a longer test timeout does not raise that cap.
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData, null, { timeout: 60000 })
    await page.evaluate(() => {
      window.store.setLayout('c2')
      window.store.addTab(undefined, undefined, 1)
    })
    await page.waitForFunction(() => window.refs.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData, null, { timeout: 60000 })
    await page.locator('.session-current .term-controls .anticon-search').click()
    const search = page.locator('.term-search-wrap input')
    await expect(search).toBeFocused()
    await search.fill('original query')

    await page.locator('.session-batch-active:not(.session-current) .xterm-screen').click()
    await expect(page.locator('.session-current .xterm-helper-textarea')).toBeFocused()
    await expect(search).toHaveValue('original query')
  } finally {
    await app.close()
  }
})
