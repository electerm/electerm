const { _electron: electron, expect } = require('@playwright/test')
const { once } = require('node:events')
const { Server } = require('ws')
const { buildLaunchOptions } = require('./launch-options')

module.exports = async function remoteStartup () {
  const broker = new Server({ host: '127.0.0.1', port: 0, path: '/v1' })
  await once(broker, 'listening')
  const server = '127.0.0.1:' + broker.address().port
  broker.on('connection', ws => {
    ws.once('message', () => ws.send(JSON.stringify({ type: 'waiting', room: 'ab'.repeat(16), seconds: 300 })))
  })
  let app
  try {
    app = await electron.launch(buildLaunchOptions())
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.remoteHost.preferences)
    await app.evaluate(({ app }, server) => {
      const lib = name => process.mainModule.require(app.getAppPath() + '/lib/' + name)
      lib('remote-signaling').addresses = () => []
      lib('remote-platform').hostInput = () => ({})
      // Exercise registration without contacting a public server.
      const internet = lib('remote-internet')
      const create = internet.createInternet
      global.registrations = []
      internet.createInternet = (address, ...args) => {
        global.registrations.push(address)
        return create(server, ...args)
      }
    }, server)
    const open = () => page.locator('.remote-host-button').click()
    const saved = () => page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'preferences'))
    const registrations = () => app.evaluate(() => global.registrations)
    const panel = page.locator('.remote-settings')
    const startup = panel.locator('#remote-startup')
    const custom = panel.getByRole('radio', { name: 'Custom server' })
    const official = panel.getByRole('radio', { name: /Official/ })
    const address = panel.getByRole('textbox', { name: 'Custom server' })
    const stop = panel.getByRole('button', { name: 'Stop listening' })
    const status = panel.getByRole('status')
    await open()
    await expect(startup).toBeDisabled()
    await panel.getByText('Custom server', { exact: true }).click()
    await address.fill('bad:99999')
    await expect(startup).toBeDisabled()
    await address.fill(server)
    await expect.poll(saved).toMatchObject({ network: 'custom', customServer: server, autoStart: false })
    await page.reload()
    await open()
    await expect(custom).toBeChecked()
    await expect(address).toHaveValue(server)
    await expect(startup).not.toBeChecked()
    expect(await registrations()).toEqual([])

    await startup.click()
    await expect.poll(saved).toMatchObject({ autoStart: true })
    await page.reload()
    await open()
    await expect(status).toHaveText('Waiting for connection')
    expect(await registrations()).toEqual([server])
    await stop.click()
    await panel.getByText('Official · 5 min').click()
    await expect.poll(saved).toMatchObject({ network: 'official', customServer: server, autoStart: true })
    await page.reload()
    await open()
    await expect(official).toBeChecked()
    await expect(status).toHaveText('Waiting for connection')
    expect(await registrations()).toEqual([server, 'official'])
    await startup.click()
    await expect.poll(saved).toMatchObject({ network: 'official', autoStart: false })
    await page.reload()
    await open()
    await expect(official).toBeChecked()
    await panel.getByText('Custom server', { exact: true }).click()
    await expect(address).toHaveValue(server)
    await startup.click()
    await address.clear()
    await expect.poll(saved).toMatchObject({ network: 'custom', customServer: '', autoStart: true })
    await app.evaluate(({ app }) => {
      process.mainModule.require(app.getAppPath() + '/lib/remote-signaling').addresses = () => ['127.0.0.1']
    })
    await page.reload()
    await open()
    await expect(custom).toBeChecked()
    await expect(status).toHaveText('Ready')
    expect(await registrations()).toEqual([server, 'official'])
    await startup.click()
    await panel.getByText('LAN', { exact: true }).click()
    await expect.poll(saved).toMatchObject({ network: 'lan', host: '127.0.0.1', autoStart: false })
    await page.reload()
    await open()
    await expect(panel.getByRole('radio', { name: 'LAN' })).toBeChecked()
  } finally {
    await app?.close()
    for (const ws of broker.clients) ws.terminate()
    broker.close()
  }
}
