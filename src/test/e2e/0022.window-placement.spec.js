const { _electron: electron, test, expect } = require('@playwright/test')
const { resolve } = require('node:path')
const { seedStartupConfig } = require('./common/isolated-data')
const appOptions = require('./common/app-options')

test('trackpad and touchscreen pinches zoom the whole page (#5186)', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const fontSize = () => page.evaluate(() => window.refs.get('term-' + window.store.activeTabId).term.options.fontSize)
    const original = await fontSize()
    const zoom = () => page.evaluate(() => window.pre.getZoomFactor())
    const saved = () => page.evaluate(() => window.store.config.zoom)
    const cdp = await page.context().newCDPSession(page)
    const pinch = async (selector, gestureSourceType, scaleFactor) => {
      const { x, y, width, height } = await page.locator(selector).boundingBox()
      await cdp.send('Input.synthesizePinchGesture', {
        x: Math.round(x + width / 2),
        y: Math.round(y + height / 2),
        gestureSourceType,
        scaleFactor
      })
    }

    // Chromium emits Ctrl+wheel without a touch pointer for trackpads.
    await pinch('.session-current .xterm-screen', 'mouse', 1.25)
    await expect.poll(saved).toBeGreaterThan(1)
    const enlarged = await saved()
    expect(await zoom()).toBeCloseTo(enlarged)
    expect(await page.evaluate(() => window.store.isTouchDevice)).toBe(false)
    expect(await fontSize()).toBe(original)
    await pinch('.sidebar-bar', 'mouse', 0.8)
    await expect.poll(saved).toBeLessThan(enlarged)
    expect(await zoom()).toBeCloseTo(await saved())

    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
    const beforeTouch = await saved()
    await pinch('.sidebar-bar', 'touch', 0.8)
    await expect.poll(saved).toBeLessThan(beforeTouch)
    expect(await zoom()).toBeCloseTo(await saved())
    expect(await page.evaluate(() => window.store.isTouchDevice)).toBe(true)
    await page.locator('.zoom-reset-icon').click()
    await expect.poll(zoom).toBeCloseTo(1)
    expect(await fontSize()).toBe(original)

    // A second finger can turn an in-progress divider drag into a pinch.
    // The saved split was valid in a wider window. Reapplying the current
    // minimum pane width on cancellation would lose the original ratio.
    await page.setViewportSize({ width: 960, height: 720 })
    await page.waitForFunction(() => window.store.width === 960)
    await page.evaluate(() => {
      window.store.setLayout('c2')
      window.store.setLayoutSplit(0, 0.7, 1300)
    })
    const divider = page.locator('.layout-handle').first()
    await divider.waitFor()
    const split = () => page.evaluate(() => window.store.layoutSplits.c2[0])
    const initial = await split()
    const { x, y, width, height } = await divider.boundingBox()
    const finger = { id: 1, x: x + width / 2, y: y + height / 2 }
    const moved = { ...finger, x: finger.x - 90 }
    const other = { id: 2, x: finger.x - 200, y: finger.y }
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', finger)
    await touch('touchMove', moved)
    await expect.poll(split).toBeLessThan(initial)
    await touch('touchStart', moved, other)
    await touch('touchMove', { ...moved, x: moved.x + 50 }, other)
    await touch('touchEnd')
    await expect.poll(saved).toBeGreaterThan(1)
    expect(await split()).toBe(initial)
    await page.evaluate(() => window.store.onZoomReset())
  } finally {
    await app.close()
  }
})

test('the loading page and configured layout use the same saved zoom', async () => {
  const { env, args } = appOptions
  seedStartupConfig(env.DATA_PATH, { zoom: 1.25, initDefaultTabOnStart: false })
  const app = await electron.launch({
    env,
    args: [resolve(__dirname, 'common/titlebar-app.js'), ...args.slice(1)]
  })
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    expect(await page.evaluate(() => window.pre.getZoomFactor())).toBeCloseTo(1.25)
    expect(await app.evaluate(({ app }) => app.loadingZoom)).toBeCloseTo(1.25)
  } finally {
    await app.close()
  }
})

test('macOS restores both windows at their native widths with a zoomed renderer', async () => {
  test.skip(process.platform !== 'darwin', 'macOS window placement')
  test.setTimeout(60000)
  seedStartupConfig(appOptions.env.DATA_PATH, { zoom: 1.25, restoreSessionOnStart: true })
  let app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.watchbookmarks && window.store.configLoaded)
    const opened = app.waitForEvent('window')
    await first.evaluate(() => window.pre.runGlobalAsync('newWindow'))
    const second = await opened
    await second.waitForFunction(() => window.watchbookmarks && window.store.configLoaded)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().forEach((win, i) => win.setBounds({
        x: 60, y: 70, width: 900 + i * 100, height: 600
      }))
    })
    await expect.poll(() => first.evaluate(async () => {
      const sizes = await Promise.all(['windowSize', 'windowSize:1'].map(_id =>
        window.pre.runGlobalAsync('dbAction', 'lastStates', 'findOne', { _id })))
      return sizes.map(size => size?.value.innerWidth).sort((a, b) => a - b)
    })).toEqual([900, 1000])
    const child = app.process()
    await app.close()
    expect(child.exitCode).toBe(0)

    app = await electron.launch(appOptions)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map(win => win.getNormalBounds().width).sort((a, b) => a - b)
    )).toEqual([900, 1000])
  } finally {
    await app.close()
  }
})

async function checkWindowPlacement (scale) {
  test.skip(process.platform !== 'win32', 'Windows native window placement')
  test.setTimeout(60000)
  const env = { ...appOptions.env }
  const launch = () => electron.launch({
    env,
    args: [resolve(__dirname, 'common/titlebar-app.js'), '--force-device-scale-factor=' + scale]
  })
  let app
  try {
    app = await launch()
    await app.firstWindow()
    const normalBounds = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { x, y, width, height } = screen.getPrimaryDisplay().workArea
      win.setBounds({
        x: x + 30,
        y: y + 30,
        width: Math.round(width * 0.7),
        height: Math.round(height * 0.7)
      })
      const bounds = win.getBounds()
      win.maximize()
      return bounds
    })
    await app.close()

    app = await launch()
    await app.firstWindow()
    const state = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      return { visible: win.isVisible(), maximized: win.isMaximized(), fullscreen: win.isFullScreen() }
    })
    expect(state).toEqual({ visible: true, maximized: true, fullscreen: false })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
    await expect.poll(bounds).toEqual(normalBounds)
    await app.close()

    app = await launch()
    await app.firstWindow()
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(false)
    expect(await bounds()).toEqual(normalBounds)
    // The cross-monitor refitter uses setBounds(). Its last change must survive
    // even if the user minimizes and exits before the queued write runs.
    const movedBounds = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const current = win.getBounds()
      win.setBounds({ ...current, x: current.x + 20, y: current.y + 20 })
      const moved = win.getBounds()
      win.minimize()
      return moved
    })
    await app.close()

    app = await launch()
    await app.firstWindow()
    expect(await bounds()).toEqual(movedBounds)
  } finally {
    await app?.close()
  }
}

for (const scale of [1, 1.25, 1.5]) {
  test(`Windows restores maximized and normal bounds at ${scale * 100}% scale`, () => checkWindowPlacement(scale))
}
