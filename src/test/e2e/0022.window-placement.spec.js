const { _electron: electron, test, expect } = require('@playwright/test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

test('Windows reopens maximized and restores the original normal bounds', async () => {
  test.skip(process.platform !== 'win32', 'Windows native window placement')
  test.setTimeout(60000)
  const dataDir = mkdtempSync(join(tmpdir(), 'electerm-placement-'))
  const env = { ...process.env, DATA_PATH: dataDir, NODE_TEST: 'yes' }
  delete env.ELECTRON_RUN_AS_NODE
  const launch = () => electron.launch({
    env,
    args: [resolve(__dirname, 'common/titlebar-app.js')]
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
  } finally {
    await app?.close()
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
  }
})
