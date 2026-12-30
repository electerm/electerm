const { _electron: electron, expect } = require('@playwright/test')
const { once } = require('node:events')
const { Server } = require('ws')
const { buildLaunchOptions } = require('./launch-options')

async function expectOtherHost (page, network, customServer) {
  const panel = page.locator('.remote-settings')
  await expect(panel.getByRole('button', { name: 'Show host window' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.store.remoteHost)).toMatchObject({
    step: 'listening',
    otherWindow: true,
    invitation: null,
    preferences: { network, customServer, autoStart: true }
  })
  await expect(panel.locator('.remote-quick-connect, #remote-static-password, #remote-startup')).toHaveCount(0)
}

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
    const official = panel.getByRole('radio', { name: 'remote.electerm.org' })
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
    await expect(panel.getByRole('heading', { name: server + ' · 300s' })).toBeVisible()
    await page.evaluate(() => window.store.setConfig({ hideIP: true }))
    await expect(panel.getByRole('heading', { name: server.replace('127.0.0.1', '127.0.*.*') + ' · 300s' })).toBeVisible()
    await page.evaluate(() => window.store.setConfig({ hideIP: false }))
    expect(await registrations()).toEqual([server])
    const opened = app.waitForEvent('window')
    await page.evaluate(() => window.pre.runGlobalAsync('newWindow'))
    const second = await opened
    const otherPanel = second.locator('.remote-settings')
    await second.locator('.remote-host-button').click()
    await expectOtherHost(second, 'custom', server)
    await expect(panel.locator('.remote-quick-connect')).toHaveCount(2)
    expect(await registrations()).toEqual([server])
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(panel).toBeHidden()
    await otherPanel.getByRole('button', { name: 'Show host window' }).click()
    await stop.click()
    await expect(status).toHaveText('Ready')
    await expect(otherPanel.getByRole('status')).toHaveText('Ready')

    // Concurrent edits to different fields must both survive.
    await Promise.all([
      page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, { port: 7445 })),
      second.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, { host: '127.0.0.1' }))
    ])
    await expect.poll(saved).toMatchObject({ port: 7445, host: '127.0.0.1', customServer: server, autoStart: true })

    // With the listener free, a secondary window still needs a manual start.
    await second.reload()
    await second.locator('.remote-host-button').click()
    await expect(otherPanel.locator('#remote-startup')).toBeChecked()
    await expect(otherPanel.getByRole('status')).toHaveText('Ready')
    await address.fill('example.org:')
    await expect(otherPanel.getByRole('textbox', { name: 'Custom server' })).toHaveValue('')
    await otherPanel.locator('#remote-startup').click()
    await expect(startup).not.toBeChecked()
    await expect(address).toHaveValue('example.org:')
    await address.fill(server)
    await expect(otherPanel.getByRole('textbox', { name: 'Custom server' })).toHaveValue(server)
    await startup.click()
    await expect(otherPanel.locator('#remote-startup')).toBeChecked()
    // Let the first window start its displayed server before it receives
    // the second window's newly saved mode.
    await app.evaluate(({ app }) => {
      const state = process.mainModule.require(app.getAppPath() + '/lib/last-state')
      const get = state.get
      state.get = key => {
        if (key !== 'remoteHost') return get(key)
        state.get = get
        return new Promise(resolve => { global.releaseHostRead = () => resolve(get(key)) })
      }
    })
    await otherPanel.getByText('remote.electerm.org', { exact: true }).click()
    await expect.poll(() => app.evaluate(() => !!global.releaseHostRead)).toBe(true)
    await panel.getByRole('button', { name: 'Start sharing' }).click()
    await expect(status).toHaveText('Waiting for connection')
    await app.evaluate(() => { global.releaseHostRead() })
    await expect(panel.getByRole('note')).toContainText('startup address')
    await expect(custom).toBeChecked()
    await expect(address).toHaveValue(server)
    // Turning startup off is always possible. Enabling it again requires
    // seeing the saved connection that will actually start.
    await startup.click()
    await expect(startup).toBeDisabled()
    await expect.poll(saved).toMatchObject({ network: 'official', autoStart: false })
    await stop.click()
    await expect(official).toBeChecked()
    await expect(startup).toBeEnabled()
    await startup.click()
    await expect.poll(saved).toMatchObject({ network: 'official', customServer: server, autoStart: true })
    await otherPanel.getByRole('button', { name: 'Start sharing' }).click()
    await expect(otherPanel.getByRole('status')).toHaveText('Waiting for connection')
    await expect(otherPanel.getByRole('heading', { name: 'remote.electerm.org · 300s' })).toBeVisible()
    await expectOtherHost(page, 'official', server)
    expect(await registrations()).toEqual([server, server, 'official'])
    const closed = second.waitForEvent('close')
    await second.evaluate(() => { window.pre.runGlobalAsync('closeApp') })
    await closed
    await expect(status).toHaveText('Ready')
    await expect(panel.getByRole('button', { name: 'Start sharing' })).toBeEnabled()

    await page.reload()
    await open()
    await expect(official).toBeChecked()
    await expect(status).toHaveText('Waiting for connection')
    expect(await registrations()).toEqual([server, server, 'official', 'official'])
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
    expect(await registrations()).toEqual([server, server, 'official', 'official'])
    await startup.click()
    await panel.getByText('LAN', { exact: true }).click()
    await expect.poll(saved).toMatchObject({ network: 'lan', host: '127.0.0.1', autoStart: false })
    await page.reload()
    await open()
    await expect(panel.getByRole('radio', { name: 'LAN' })).toBeChecked()
    await expect(panel.locator('#remote-port')).toHaveValue('7445')
  } finally {
    await app?.close()
    for (const ws of broker.clients) ws.terminate()
    broker.close()
  }
}
