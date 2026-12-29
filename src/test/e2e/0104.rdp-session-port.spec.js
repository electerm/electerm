const { _electron: electron, test, expect } = require('@playwright/test')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

// IronRDP writes its first RDCleanPath request as a DOM Blob. The proxy must
// receive the bytes and send its binary error response back to the real WASM
// client even when Chromium cannot open any network WebSocket.
test('IronRDP reports the remote connection refusal over the desktop session port', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-rdp-port-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    await app.evaluate(({ BrowserWindow }) => {
      global.blockedGraphicsWebSockets = []
      BrowserWindow.getAllWindows()[0].webContents.session.webRequest.onBeforeRequest((details, respond) => {
        const block = details.resourceType === 'webSocket'
        if (block) global.blockedGraphicsWebSockets.push(new URL(details.url).pathname)
        respond({ cancel: block })
      })
    })
    const reservation = net.createServer()
    reservation.listen(0, '127.0.0.1')
    await once(reservation, 'listening')
    const { port } = reservation.address()
    await new Promise(resolve => reservation.close(resolve))
    await page.evaluate(port => {
      window.store.addTab({ type: 'rdp', host: '127.0.0.1', port, username: 'rdp-fixture', nla: false, nativeRdp: false })
    }, port)
    await expect(page.getByText(`127.0.0.1:${port} refused the connection`, { exact: false })).toBeVisible({ timeout: 20000 })
    expect(await app.evaluate(() => global.blockedGraphicsWebSockets)).toEqual([])
  } finally {
    await app?.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
