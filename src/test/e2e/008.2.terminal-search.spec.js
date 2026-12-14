const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('search matches leave the clipboard alone while mouse and touch selections still copy', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData, null, { timeout: 60000 })
    const term = await page.evaluateHandle(() => {
      window.clipboardWrites = []
      window.pre.writeClipboard = text => window.clipboardWrites.push(text)
      window.store.updateConfig({ copyWhenSelect: true })
      return window.refs.get('term-' + window.store.activeTabId).term
    })
    const writes = () => page.evaluate(() => window.clipboardWrites)
    await term.evaluate(t => t.write('\r\nold find3324\r\nnew find3324\r\n'))
    await page.locator('.session-current .term-controls .anticon-search').click()
    const search = page.locator('.term-search-wrap')
    const input = search.locator('input')
    await input.fill('find3324')
    await expect(search).toContainText('(2/2)')
    await search.locator('.anticon-arrow-left').click()
    await expect(search).toContainText('(1/2)')
    await search.locator('.anticon-arrow-right').click()
    await expect(search).toContainText('(2/2)')

    // New output makes the addon repeat the search without a toolbar action.
    await term.evaluate(t => {
      t.clearSelection()
      t.write('\r\nmanual3324 find3324\r\n')
    })
    await expect(search).toContainText('(3/3)')
    expect(await term.evaluate(t => t.getSelection())).toBe('find3324')
    expect(await writes()).toEqual([])

    // A double tap can reselect exactly the range that search highlighted.
    const drag = await term.evaluate(t => {
      const pane = window.refs.get('term-' + window.store.activeTabId)
      const box = t.element.querySelector('.xterm-screen').getBoundingClientRect()
      const { x, y } = t.getSelectionPosition().start
      const rowCenter = (y - t.buffer.active.viewportY + 0.5) * box.height / t.rows
      const touch = {
        clientX: box.left + (x + 0.5) * box.width / t.cols,
        clientY: box.top + rowCenter
      }
      pane.handleTap(touch)
      pane.handleTap(touch)
      return {
        x: box.left + x * box.width / t.cols,
        y: touch.clientY,
        width: t.getSelection().length * box.width / t.cols
      }
    })
    expect(await term.evaluate(t => t.getSelection())).toBe('find3324')
    expect(await writes()).toEqual(['find3324'])

    // Search again, clear the input, then drag over the same range.
    await input.fill('')
    await expect(search).not.toContainText('(3/3)')
    await input.fill('find3324')
    await expect(search).toContainText('(3/3)')
    expect(await term.evaluate(t => t.getSelection())).toBe('find3324')
    await input.fill('')
    await expect.poll(() => term.evaluate(t => t.hasSelection())).toBe(false)
    expect(await writes()).toEqual(['find3324'])
    await page.mouse.move(drag.x + 1, drag.y)
    await page.mouse.down()
    await page.mouse.move(drag.x + drag.width + 1, drag.y, { steps: 5 })
    await page.mouse.up()
    await expect.poll(writes).toEqual(['find3324', 'find3324'])
  } finally {
    await app.close()
  }
})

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
