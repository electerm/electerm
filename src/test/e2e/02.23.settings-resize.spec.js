const { test, expect, _electron: electron } = require('@playwright/test')
const appOptions = require('./common/app-options')

test('settings split respects pane minimums and remembers each tab across window sizes', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.activeTabId && window.store.configLoaded && !window.store.initLoadingData)
    const panel = page.locator('.setting-wrap .setting-col')
    const handle = panel.locator('.setting-handle')
    const left = panel.locator('.setting-row-left')
    const right = panel.locator('.setting-row-right')

    async function resizeWindow (width) {
      await app.evaluate(({ BrowserWindow }, width) => {
        BrowserWindow.getAllWindows()[0].setContentSize(width, 740)
      }, width)
      await page.waitForFunction(width => window.store.innerWidth === width, width)
    }

    async function dragTo (fraction) {
      const box = await panel.boundingBox()
      const grip = await handle.boundingBox()
      const y = grip.y + grip.height / 2
      await page.mouse.move(grip.x + grip.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * fraction, y, { steps: 5 })
      await page.mouse.up()
    }

    const split = () => left.evaluate(el => el.offsetWidth / el.parentElement.offsetWidth)
    await resizeWindow(1200)
    await page.evaluate(() => window.store.openSetting())
    await expect(left).toHaveCSS('width', '230px')
    await handle.press('ArrowRight')
    await expect(left).toHaveCSS('width', '240px')
    await dragTo(0.01)
    await expect(left).toHaveCSS('width', '200px')
    await dragTo(0.99)
    await expect(right).toHaveCSS('width', '450px')
    await dragTo(0.5)
    await expect.poll(split).toBeCloseTo(0.5, 2)

    await resizeWindow(1000)
    await expect.poll(split).toBeCloseTo(0.5, 2)
    // The sidebar leaves less than 800px for the drawer in a desktop window.
    await resizeWindow(820)
    await expect(handle).toHaveCount(0)
    await expect(left).toBeVisible()
    await expect(right).toHaveCSS('width', '450px')
    await resizeWindow(720)
    await expect(handle).toHaveCount(0)
    await expect(right).toBeHidden()
    await left.locator('button').first().click()
    await expect(right).toBeVisible()
    await expect(left).toBeHidden()
    await resizeWindow(1200)
    await expect.poll(split).toBeCloseTo(0.5, 2)

    await page.evaluate(() => window.store.handleChangeSettingTab('bookmarks'))
    await expect(left).toHaveCSS('width', '440px')
    await dragTo(0.01)
    await expect(left).toHaveCSS('width', '300px')
    await page.evaluate(() => window.store.handleChangeSettingTab('setting'))
    await expect.poll(split).toBeCloseTo(0.5, 2)
    await handle.dblclick()
    await expect(left).toHaveCSS('width', '230px')
  } finally {
    await app.close()
  }
})
