const { _electron: electron, expect } = require('@playwright/test')
const { buildLaunchOptions } = require('./launch-options')
const { tryBind } = require('../../../app/lib/free-port')
const extendClient = require('./client-extend')

// Exercise both desktop processes, TLS pairing, the display permission
// handler, WebRTC and the input adapter. Only capture the test app's own tab.
module.exports = async function remoteDesktop () {
  const port = await tryBind(0)
  const host = await electron.launch(buildLaunchOptions())
  let viewer
  try {
    const sharing = await host.firstWindow()
    await sharing.waitForFunction(() => window.store?.configLoaded)
    await host.evaluate(({ app, screen }) => {
      const lib = name => process.mainModule.require(app.getAppPath() + '/lib/' + name)
      lib('remote-signaling').addresses = () => ['127.0.0.1']
      const platform = lib('remote-platform')
      const prepare = platform.prepareControl
      platform.prepareControl = (owner, robot, stop) => {
        const display = screen.getPrimaryDisplay()
        const testScreen = new (process.mainModule.require('node:events').EventEmitter)()
        testScreen.getPrimaryDisplay = () => display
        testScreen.getAllDisplays = () => [display]
        return prepare(owner, robot, stop, {
          screen: testScreen,
          desktopCapturer: { getSources: async () => [owner.mainFrame] }
        })
      }
      global.inputs = []
      platform.hostInput = () => ({
        setMouseDelay () {},
        setKeyboardDelay () {},
        updateScreenMetrics () {},
        moveMouse: (...args) => global.inputs.push(['move', ...args]),
        dragMouse: (...args) => global.inputs.push(['drag', ...args]),
        mouseClick: (...args) => global.inputs.push(['click', ...args]),
        mouseToggle: (...args) => global.inputs.push(['button', ...args]),
        keyToggle: (key, state) => global.inputs.push(['key', key, state]),
        scrollMouse: () => global.inputs.push(['wheel'])
      })
    })
    await sharing.evaluate(() => {
      const devices = navigator.mediaDevices
      const capture = devices.getDisplayMedia.bind(devices)
      devices.getDisplayMedia = async options => {
        const stream = await capture(options)
        window.testTrack = stream.getVideoTracks()[0]
        return stream
      }
    })
    const bar = sharing.locator('.sidebar-bar')
    const remote = bar.getByRole('button', { name: 'Electerm Remote' })
    await expect(bar.locator('.anticon-picture')).toHaveCount(0)
    await expect(bar.locator('.control-icon-wrap:has(.anticon-thunderbolt) + .control-icon-wrap')).toHaveAttribute('title', 'Electerm Remote')
    await remote.click()
    await sharing.getByLabel('LAN port').fill(String(port))
    await sharing.getByText('Start sharing', { exact: true }).click()
    await expect(sharing.locator('.remote-code')).toHaveText('127.0.0.1:' + port)

    viewer = await electron.launch(buildLaunchOptions())
    const page = await viewer.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    extendClient(page, viewer)
    await page.newConnection()
    await page.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
    await page.locator('#electerm-remote-form_host').fill('127.0.0.1')
    await page.locator('#electerm-remote-form_port').fill(String(port))
    await page.locator('#electerm-remote-form .bf-actions .ant-btn-primary').click()
    const code = page.locator('.remote-code')
    const hostCount = remote.locator('.ant-badge-count')
    const viewerCount = page.locator('.remote-host-button .ant-badge-count')
    await expect(code).toHaveText(/^\d{8}$/, { timeout: 15000 })
    await expect(sharing.getByLabel('Pairing code')).toBeVisible()
    await expect(hostCount).toHaveCount(0)
    await expect(viewerCount).toHaveCount(0)
    expect(await sharing.evaluate(() => !!window.testTrack)).toBe(false)
    await sharing.getByLabel('Pairing code').fill(await code.textContent())
    await sharing.getByText('Allow control', { exact: true }).click()
    const video = page.locator('video.remote-video')
    await expect(video).toBeVisible({ timeout: 20000 })
    await expect(hostCount).toHaveAttribute('title', '1')
    await expect(viewerCount).toHaveAttribute('title', '1')
    await expect.poll(() => video.evaluate(el => el.videoWidth), { timeout: 10000 }).toBeGreaterThan(0)
    await video.click()
    await page.keyboard.press('KeyA')
    await page.mouse.wheel(0, 100)
    const inputs = () => host.evaluate(() => global.inputs)
    await expect.poll(inputs).toContainEqual(['wheel'])
    expect(await inputs()).toEqual(expect.arrayContaining([
      ['button', 'down', 'left'], ['button', 'up', 'left'],
      ['key', 'a', 'down'], ['key', 'a', 'up']
    ]))
    await page.mouse.down({ button: 'left' })
    await page.mouse.down({ button: 'right' })
    await page.mouse.up({ button: 'left' })
    await page.mouse.up({ button: 'right' })
    await page.keyboard.down('Shift')
    await expect.poll(inputs).toContainEqual(['key', 'shift', 'down'])
    expect((await inputs()).filter(([type]) => type === 'button').slice(-4)).toEqual([
      ['button', 'down', 'left'], ['button', 'down', 'right'],
      ['button', 'up', 'left'], ['button', 'up', 'right']
    ])
    await sharing.getByText('Stop sharing', { exact: true }).click()
    await expect(video).toBeHidden()
    await expect(hostCount).toHaveCount(0)
    await expect(viewerCount).toHaveCount(0)
    expect(await inputs()).toContainEqual(['key', 'shift', 'up'])
    expect(await sharing.evaluate(() => window.testTrack.readyState)).toBe('ended')
    expect(await tryBind(port)).toBe(port)
  } finally {
    await viewer?.close()
    await host.close()
  }
}
