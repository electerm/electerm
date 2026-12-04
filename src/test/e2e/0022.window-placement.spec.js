const { _electron: electron, test, expect } = require('@playwright/test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

async function checkWindowPlacement (scale) {
  test.skip(process.platform !== 'win32', 'Windows native window placement')
  test.setTimeout(60000)
  const dataDir = mkdtempSync(join(tmpdir(), 'electerm-placement-'))
  const env = { ...process.env, DATA_PATH: dataDir, NODE_TEST: 'yes' }
  delete env.ELECTRON_RUN_AS_NODE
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
      return { maximized: win.isMaximized(), fullscreen: win.isFullScreen() }
    })
    expect(state).toEqual({ maximized: true, fullscreen: false })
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
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
  }
}

for (const scale of [1, 1.25, 1.5]) {
  test(`Windows restores maximized and normal bounds at ${scale * 100}% scale`, () => checkWindowPlacement(scale))
}
