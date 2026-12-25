const { _electron: electron, test, expect } = require('@playwright/test')
const { resolve } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { userConfigId } = require('../../app/common/constants')
const defaultUserName = require('../../app/common/default-user-name')
const appOptions = require('./common/app-options')

test('the loading page and configured layout use the same saved zoom', async () => {
  const { env, args } = appOptions
  const db = new DatabaseSync(resolve(env.DATA_PATH, 'users', defaultUserName, 'electerm_data.db'))
  try {
    db.prepare('INSERT INTO data (_id, data) VALUES (?, ?)').run(userConfigId, JSON.stringify({
      zoom: 1.25, allowMultiInstance: true, initDefaultTabOnStart: false
    }))
  } finally {
    db.close()
  }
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
