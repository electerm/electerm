const { _electron: electron, test, expect } = require('@playwright/test')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { resolve } = require('node:path')
const appOptions = require('./common/app-options')

const HTCLIENT = 1
const HTCAPTION = 2
const HTMAXBUTTON = 9

// What the OS would do with a click at that point: HTCAPTION drags the window,
// HTCLIENT leaves it to the page, HTMAXBUTTON is a native caption button.
async function captionHitTest (app, page) {
  const handle = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readBigUInt64LE().toString()
  )
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  return async point => {
    const { stdout } = await promisify(execFile)('powershell.exe', [
      '-NoProfile', '-File', resolve(__dirname, 'common/window-hit-test.ps1'),
      '-WindowHandle', handle,
      '-X', String(Math.round(point.x * dpr)),
      '-Y', String(Math.round(point.y * dpr))
    ], { windowsHide: true })
    return Number(stdout.trim())
  }
}

// Its own app name, so it runs beside an open electerm
function launchTitleBarApp () {
  return electron.launch({
    env: appOptions.env,
    args: [resolve(__dirname, 'common/titlebar-app.js')]
  })
}

test('Windows keeps the empty titlebar draggable next to a tab with a long title', async () => {
  test.skip(process.platform !== 'win32', 'Windows native caption hit testing')
  test.setTimeout(60000)
  const app = await launchTitleBarApp()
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
        maximize: { x: window.innerWidth - 70, y: 20 }
      }
    })
    // The clipped part of the title text reaches the empty point being tested
    expect(geometry.titleRight).toBeGreaterThan(geometry.blank.x)

    const hitTest = await captionHitTest(app, page)
    await expect.poll(() => hitTest(geometry.blank), {
      message: 'Empty titlebar space past a long tab title must drag the window'
    }).toBe(HTCAPTION)
    expect(await hitTest(geometry.tab)).toBe(HTCLIENT)
    expect(await hitTest(geometry.add)).toBe(HTCLIENT)
    expect(await hitTest(geometry.maximize)).toBe(HTMAXBUTTON)
  } finally {
    await app.close()
  }
})

test('Windows keeps the reserved drag area draggable when the tab bar is full', async () => {
  test.skip(process.platform !== 'win32', 'Windows native caption hit testing')
  test.setTimeout(60000)
  const app = await launchTitleBarApp()
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setBounds({ x: 100, y: 100, width: 1062, height: 793 })
    })
    await page.waitForFunction(() => document.querySelector('.wco .tabs .tab'))
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) window.store.addTab()
    })
    const toolbar = page.locator('.wco-bar .tabs-extra')
    await expect(toolbar).toBeVisible()
    // Back to the start, so clipped tabs run underneath the gap: their native
    // no-drag boxes reach past the scroll viewport that hides them.
    await page.locator('.wco-bar .tabs-inner').evaluate(el => {
      el.scrollTo({ left: 0, behavior: 'instant' })
    })
    const measureGap = () => toolbar.evaluate(el => {
      const caption = navigator.windowControlsOverlay.getTitlebarAreaRect()
      const bar = el.getBoundingClientRect()
      return {
        left: bar.right,
        right: caption.right,
        y: caption.height / 2,
        width: caption.right - bar.right
      }
    })
    // The caption rect and the width the bar reserves settle on different frames.
    await expect.poll(async () => (await measureGap()).width, {
      message: 'A full bar must hold a 40px drag area ahead of the caption buttons'
    }).toBeCloseTo(40, 0)
    const gap = await measureGap()

    const hitTest = await captionHitTest(app, page)
    for (const x of [gap.left + 2, gap.right - 2]) {
      expect(await hitTest({ x, y: gap.y })).toBe(HTCAPTION)
    }
    // Holding the gap open must not cost the toolbar its own clicks.
    const trigger = await toolbar.locator('.session-list-trigger').boundingBox()
    expect(await hitTest({
      x: trigger.x + trigger.width / 2,
      y: trigger.y + trigger.height / 2
    })).toBe(HTCLIENT)
    await toolbar.locator('.session-list-trigger').click()
    await expect(page.locator('.session-list-row')).toHaveCount(11)
  } finally {
    await app.close()
  }
})

test('Windows takes the drag area only from room the tabs can spare', async () => {
  test.skip(process.platform !== 'win32', 'Windows native caption hit testing')
  test.setTimeout(60000)
  const app = await launchTitleBarApp()
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    // Three columns draw the window controls in the last pane: fill that one.
    await page.evaluate(() => {
      const { store } = window
      store.setLayout('c3')
      for (let i = 0; i < 8; i++) store.addTab()
      for (const tab of store.tabs) store.updateTab(tab.id, { batch: 2 })
    })
    // spare: the width the strip would have without any drag area, 166px being
    // what it leaves for the layout menu and the overflow toolbar (tabs.styl)
    const pane = () => page.evaluate(() => {
      const bar = document.querySelector('.layout-item.v3 .tabs.has-drag-area')
      if (!bar) {
        return null
      }
      const gap = parseFloat(window.getComputedStyle(bar, '::after').width) || 0
      const controls = parseFloat(window.getComputedStyle(bar).paddingRight) - gap
      return {
        gap,
        spare: bar.getBoundingClientRect().width - controls - 166,
        strip: bar.querySelector('.tabs-inner').getBoundingClientRect().width
      }
    })

    await page.setViewportSize({ width: 1600, height: 800 })
    // the split is applied a render after the resize: a column is a third of
    // the window, so wait for that before measuring what the pane has to spare
    await page.waitForFunction(() => {
      const bar = document.querySelector('.layout-item.v3 .tabs')
      return !!bar && bar.getBoundingClientRect().width < window.innerWidth / 2
    })
    await expect.poll(async () => (await pane())?.gap).toBe(40)
    const wide = await pane()
    expect(wide.strip).toBeCloseTo(wide.spare - 40, 0)

    // A column is a third of the window, so this leaves the pane some 20px
    // short of the gap: nothing to spare, and the bar stays as it was.
    const width = Math.round(1600 - 3 * (wide.spare - 20))
    await page.setViewportSize({ width, height: 800 })
    await page.waitForFunction(w => window.store.width === w, width)
    await expect.poll(async () => (await pane())?.spare).toBeLessThan(40)
    const narrow = await pane()
    expect(narrow.gap).toBe(0)
    expect(narrow.strip).toBeCloseTo(narrow.spare, 0)
  } finally {
    await app.close()
  }
})
