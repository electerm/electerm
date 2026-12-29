const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

test('live SSH output keeps the search match on screen until search is closed', async () => {
  const options = isolatedAppOptions(test.info().outputPath('app'))
  let shell, app
  const server = await startTestSshServer({
    port: 0,
    rootDir: options.env.TEMP,
    onShell: channel => { shell = channel }
  })
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, options.env.HOME)
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const id = await page.evaluate(opts => window.store.addTab(opts), {
      type: 'ssh', host: '127.0.0.1', port, username: TEST_USERNAME, password: TEST_PASSWORD, enableSftp: false
    })
    await page.waitForFunction(id => window.refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData, id)
    const term = await page.evaluateHandle(id => window.refs.get('term-' + id).term, id)
    const rows = await term.evaluate(t => t.rows)
    const output = async (count, last) => {
      shell.write('heartbeat\r\n'.repeat(count) + last + '\r\n')
      await page.waitForFunction(({ term, last }) => {
        const b = term.buffer.active
        return b.getLine(b.baseY + b.cursorY - 1)?.translateToString(true) === last
      }, { term, last })
    }
    const screenRow = () => term.evaluate(t => t.getSelectionPosition()?.start.y - t.buffer.active.viewportY)
    const following = () => term.evaluate(t => t.buffer.active.viewportY === t.buffer.active.baseY)
    await output(rows, 'WARN match2981')
    const toggle = page.locator('.session-current .term-controls .anticon-search')
    await toggle.click()
    const search = page.locator('.term-search-wrap')
    const input = search.locator('input')
    await input.fill('match2981')
    await expect(search).toContainText('(1/1)')
    const highlight = page.locator('.session-current .xterm-find-result-decoration.xterm-decoration-top-layer')
    await expect(highlight).toBeVisible()
    const initialY = (await highlight.boundingBox()).y
    const row = await screenRow()
    expect(row).toBeGreaterThanOrEqual(0)
    await output(rows + 1, 'first batch')
    await expect.poll(screenRow).toBe(row)
    await output(rows, 'second match2981')
    await expect(search).toContainText('(1/2)')
    expect(await screenRow()).toBe(row)
    expect(await term.evaluate(t => t.getSelection())).toBe('match2981')
    await expect.poll(async () => (await highlight.boundingBox())?.y).toBe(initialY)
    await search.locator('.anticon-close-circle').click()
    await expect.poll(following).toBe(true)
    await output(rows, 'after close')
    expect(await following()).toBe(true)

    // In a full buffer baseY stays constant as old lines are trimmed.
    await term.evaluate(t => { t.options.scrollback = 4 * t.rows })
    await output(5 * rows, 'WARN full2981')
    await toggle.click()
    await input.fill('full2981')
    await expect.poll(() => term.evaluate(t => t.getSelection())).toBe('full2981')
    const fullRow = await screenRow()
    await output(1, 'one more')
    await expect.poll(screenRow).toBe(fullRow)
    await output(rows, 'another screen')
    expect(await screenRow()).toBe(fullRow)
    await expect(highlight).toBeVisible()
    await input.fill('')
    await expect.poll(following).toBe(true)

    // Respect a manual scroll after the search stopped following output.
    await input.fill('another screen')
    await expect.poll(() => term.evaluate(t => t.getSelection())).toBe('another screen')
    await output(rows, 'new tail')
    await expect.poll(following).toBe(false)
    const manual = await term.evaluate(t => {
      t.scrollLines(-3)
      return t.buffer.active.viewportY
    })
    await toggle.click()
    await expect(search).toHaveCount(0)
    expect(await term.evaluate(t => t.buffer.active.viewportY)).toBe(manual)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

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
    await page.evaluate(() => window.store.focus())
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
