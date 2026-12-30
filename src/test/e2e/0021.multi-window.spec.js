const { _electron: electron, test, expect } = require('@playwright/test')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const appOptions = require('./common/app-options')

test.setTimeout(90000)

test('a fresh window honors --init-folder even with session restore enabled', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.watchbookmarks && window.store.configLoaded)
    await first.evaluate(async () => {
      window.store.setConfig({ restoreSessionOnStart: true, initDefaultTabOnStart: true })
      await window.et.flushConfig()
    })
    const folder = appOptions.env.DATA_PATH
    const opened = app.waitForEvent('window')
    const child = spawn(require('electron'), [...appOptions.args, '--new-window', '--init-folder', folder], {
      env: { ...appOptions.env, NODE_TEST: '' }, stdio: 'ignore', windowsHide: true
    })
    const [second, [code]] = await Promise.all([opened, once(child, 'exit')])
    expect(code).toBe(0)
    await expect(second.locator('.session-current .xterm').first()).toBeVisible()
    expect(await second.evaluate(() => [window.store.config.restoreSessionOnStart, window.initFolder])).toEqual([true, folder])
    expect(await first.evaluate(() => window.initFolder)).toBeFalsy()
  } finally {
    await app.close()
  }
})

test('the Electerm menu opens a window and Ctrl/Cmd+N still creates a bookmark', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded)
    const label = await first.evaluate(() => window.translate('newWindow'))
    await first.locator('.menu-control').click()
    const opened = app.waitForEvent('window')
    await first.locator('.system-menu-panel .context-item').getByText(label, { exact: true }).click()
    const second = await opened
    await expect(first.locator('.menu-control')).toHaveAttribute('aria-expanded', 'false')
    await expect(second.locator('.session-current .xterm').first()).toBeVisible()
    await second.keyboard.press('ControlOrMeta+n')
    await expect(second.locator('#ssh-form_host')).toBeVisible()
    expect(app.windows()).toHaveLength(2)
  } finally {
    await app.close()
  }
})

test('windows own their tabs and bounds, and dragging a tab outside opens a new window', async () => {
  let app
  try {
    app = await electron.launch(appOptions)
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    const firstWindowId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].id)

    const secondWindow = app.waitForEvent('window')
    const label = await first.evaluate(() => window.translate('newWindow'))
    const accelerator = await app.evaluate(({ Menu }, label) => {
      const menu = Menu.getApplicationMenu().items.find(item => item.role === 'window')
      const item = menu?.submenu.items.find(item => item.label.toLowerCase() === label.toLowerCase())
      if (!item) {
        throw new Error('New Window is missing from the Window menu')
      }
      item.click()
      return item.accelerator
    }, label)
    expect(accelerator).toBeFalsy()
    const second = await secondWindow
    await second.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    expect(app.windows()).toHaveLength(2)

    await first.evaluate(() => {
      const { store } = window
      store.updateTab(store.activeTabId, { title: 'first-window-tab' })
    })
    await second.evaluate(() => {
      const { store } = window
      store.updateTab(store.activeTabId, { title: 'second-window-tab' })
      store.addTab({ title: 'second-only-tab' })
    })
    await expect(first.locator('.v1 .tab')).toHaveCount(1)
    await expect(second.locator('.v1 .tab')).toHaveCount(2)
    expect(await first.evaluate(() => window.store.tabs.some(tab => tab.title === 'second-only-tab'))).toBe(false)
    expect(await second.evaluate(() => window.store.tabs.some(tab => tab.title === 'first-window-tab'))).toBe(false)

    await app.evaluate(({ BrowserWindow }, id) => {
      const windows = BrowserWindow.getAllWindows()
      const firstWin = windows.find(win => win.id === id)
      const secondWin = windows.find(win => win.id !== id)
      firstWin.setBounds({ x: 60, y: 50, width: 1000, height: 700 })
      secondWin.setBounds({ x: 120, y: 90, width: 940, height: 660 })
    }, firstWindowId)
    // Query the same native bounds we set. On Windows, outerWidth includes
    // extra frame pixels and setBounds can round by one DIP at fractional DPI.
    const bounds = () => app.evaluate(({ BrowserWindow }, id) => {
      const windows = BrowserWindow.getAllWindows()
      return [windows.find(win => win.id === id), windows.find(win => win.id !== id)]
        .map(win => win.getBounds())
    }, firstWindowId)
    await expect.poll(async () => {
      const [a, b] = await bounds()
      return Math.max(Math.abs(a.width - 1000), Math.abs(a.height - 700),
        Math.abs(b.width - 940), Math.abs(b.height - 660))
    }).toBeLessThanOrEqual(1)

    const secondClosed = second.waitForEvent('close')
    await second.evaluate(() => {
      window.pre.runGlobalAsync('closeApp', 'exit')
    })
    await secondClosed
    expect(app.windows()).toHaveLength(1)
    await expect(first.locator('.session-current .xterm').first()).toBeVisible()

    const movedTitle = 'detach-me'
    await first.evaluate(title => {
      window.store.addTab({ title })
    }, movedTitle)
    await expect(first.locator('.v1 .tab')).toHaveCount(2)
    const detachedWindow = app.waitForEvent('window')
    await first.locator('.v1 .tab').filter({ hasText: movedTitle }).evaluate(el => {
      const dataTransfer = new window.DataTransfer()
      dataTransfer.dropEffect = 'none'
      el.dispatchEvent(new window.DragEvent('dragend', {
        bubbles: true,
        dataTransfer,
        screenX: window.screenX + window.outerWidth + 100,
        screenY: window.screenY + 100
      }))
    })
    const detached = await detachedWindow
    await detached.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    await expect(first.locator('.v1 .tab')).toHaveCount(1)
    await expect(detached.locator('.v1 .tab')).toHaveCount(1)
    await expect(detached.locator('.v1 .tab').first()).toContainText(movedTitle)
    expect(await detached.evaluate(() => window.store.tabs.length)).toBe(1)
    if (process.platform === 'win32') {
      const [, initial] = await bounds()
      await app.evaluate(({ BrowserWindow }, id) => {
        BrowserWindow.getAllWindows().find(win => win.id !== id).minimize()
      }, firstWindowId)
      await expect.poll(() => first.evaluate(async () => {
        const record = await window.pre.runGlobalAsync('dbAction', 'lastStates', 'findOne', { _id: 'windowSize:1' })
        return record?.value?.normalBounds
      })).toEqual(initial)
    }
  } finally {
    if (app) {
      await app.close()
    }
  }
})
