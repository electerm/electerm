const { _electron: electron, test, expect } = require('@playwright/test')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { resolve } = require('node:path')
const appOptions = require('./common/app-options')

const HTCLIENT = 1
const HTCAPTION = 2
const HTMAXBUTTON = 9

test('Windows keeps the titlebar draggable with long titles, overflowing tabs and mobile layout', async () => {
  test.skip(process.platform !== 'win32', 'Windows native caption hit testing')
  test.setTimeout(60000)
  // Its own app name, so it runs beside an open electerm
  const app = await electron.launch({
    env: appOptions.env,
    args: [resolve(__dirname, 'common/titlebar-app.js')]
  })
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setBounds({ x: 100, y: 100, width: 1062, height: 793 })
    })
    await page.waitForFunction(() => document.querySelector('.wco .tabs .tab'))

    // A title much wider than the 200px tab, which clips it with an ellipsis
    await page.evaluate(() => {
      const { store } = window
      store.updateTab(store.activeTabId, { title: 'a long tab title '.repeat(8) })
    })
    const addBtn = page.locator('.tabs-inner .tabs-add-btn').first()
    await addBtn.waitFor()
    const geometry = await page.evaluate(() => {
      const center = el => {
        const r = el.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      }
      const tab = document.querySelector('.tabs .tab')
      const add = document.querySelector('.tabs-inner .tabs-add-btn').getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(tab.querySelector('span.tab-title > span:last-child'))
      const title = range.getBoundingClientRect()
      return {
        blank: { x: add.right + 40, y: add.y + add.height / 2 },
        titleRight: title.right,
        tab: center(tab),
        add: center(document.querySelector('.tabs-inner .tabs-add-btn')),
        maximize: { x: window.innerWidth - 70, y: 20 },
        dpr: window.devicePixelRatio
      }
    })
    // The clipped part of the title text reaches the empty point being tested
    expect(geometry.titleRight).toBeGreaterThan(geometry.blank.x)

    const handle = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readBigUInt64LE().toString()
    )
    const hitTest = async point => {
      const { stdout } = await promisify(execFile)('powershell.exe', [
        '-NoProfile', '-File', resolve(__dirname, 'common/window-hit-test.ps1'),
        '-WindowHandle', handle,
        '-X', String(Math.round(point.x * geometry.dpr)),
        '-Y', String(Math.round(point.y * geometry.dpr))
      ], { windowsHide: true })
      return Number(stdout.trim())
    }

    await expect.poll(() => hitTest(geometry.blank), {
      message: 'Empty titlebar space past a long tab title must drag the window'
    }).toBe(HTCAPTION)
    expect(await hitTest(geometry.tab)).toBe(HTCLIENT)
    expect(await hitTest(geometry.add)).toBe(HTCLIENT)
    expect(await hitTest(geometry.maximize)).toBe(HTMAXBUTTON)

    await test.step('The fullscreen exit menu clears the native caption buttons', async () => {
      await page.locator('.session-current .fullscreen-control-icon').click()
      const menu = page.locator('.session-current .remote-float-btn')
      await expect(menu).toBeVisible()
      const box = await menu.boundingBox()
      expect(await hitTest({ x: box.x + box.width / 2, y: box.y + 1 })).toBe(HTCLIENT)
      await menu.click()
      await page.locator('.anticon-fullscreen-exit').click()
      await expect(addBtn).toBeVisible()
    })

    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) window.store.addTab()
    })
    const toolbar = page.locator('.wco-bar .tabs-extra')
    await expect(toolbar).toBeVisible()
    // Leave clipped tabs behind the gap so their no-drag regions reach it.
    await page.locator('.wco-bar .tabs-inner').evaluate(el => {
      el.scrollTo({ left: 0, behavior: 'instant' })
    })
    const checkDragArea = async tools => {
      const measure = () => tools.evaluate(el => {
        const caption = navigator.windowControlsOverlay.getTitlebarAreaRect()
        return { left: el.getBoundingClientRect().right, right: caption.right, y: caption.height / 2 }
      })
      await expect.poll(async () => {
        const { left, right } = await measure()
        return right - left
      }).toBeCloseTo(40, 0)
      const gap = await measure()
      for (const x of [gap.left + 2, gap.right - 2]) {
        expect(await hitTest({ x, y: gap.y })).toBe(HTCAPTION)
      }
      const list = tools.locator('.session-list-trigger')
      const box = await list.boundingBox()
      expect(await hitTest({ x: box.x + box.width / 2, y: gap.y })).toBe(HTCLIENT)
      await list.click()
      await expect(page.locator('.session-list-row')).toHaveCount(11)
      await list.click()
    }
    await checkDragArea(toolbar)

    // The minimum desktop width switches the tab bar to the mobile layout.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setBounds({ width: 320, height: 480 })
    })
    await checkDragArea(page.locator('.wco-bar .mobile-tabs-extra'))
  } finally {
    await app.close()
  }
})
