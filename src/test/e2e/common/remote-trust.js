const { _electron: electron, expect } = require('@playwright/test')
const { once } = require('node:events')
const { createServer } = require('node:https')
const { X509Certificate, createHash } = require('node:crypto')
const { Server } = require('ws')
const { md, pki } = require('node-forge')
const { buildLaunchOptions } = require('./launch-options')
const { certificate } = require('../../../app/lib/remote-signaling')

// Match the broker's non-CA server certificate. Electron handles this
// differently from a self-signed certificate with no usage constraints.
function brokerCertificate (keys, serial = '01') {
  const cert = pki.certificateFromPem(keys.cert)
  cert.serialNumber = serial
  cert.setExtensions([
    { name: 'basicConstraints', critical: true, cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true },
    { name: 'extKeyUsage', serverAuth: true }
  ])
  cert.sign(pki.privateKeyFromPem(keys.key), md.sha256.create())
  return { key: keys.key, cert: pki.certificateToPem(cert) }
}

module.exports = async function remoteTrust () {
  const keys = brokerCertificate(await certificate())
  const publicKey = new X509Certificate(keys.cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(publicKey).digest('base64url')
  const server = createServer(keys)
  const wss = new Server({ server, path: '/v1' })
  let registrations = 0
  let joins = 0
  wss.on('connection', ws => {
    ws.once('message', data => {
      if (JSON.parse(data).type === 'join') {
        joins++
        return ws.close(4404)
      }
      registrations++
      ws.send(JSON.stringify({ type: 'waiting', room: 'ab'.repeat(16), seconds: 300 }))
    })
  })
  server.listen(0, 'localhost')
  await once(server, 'listening')
  const address = 'localhost:' + server.address().port
  let app
  try {
    app = await electron.launch(buildLaunchOptions())
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.remoteHost.preferences)
    await app.evaluate(({ app }) => {
      process.mainModule.require(app.getAppPath() + '/lib/remote-platform').hostInput = () => ({})
    })
    const open = () => page.locator('.remote-host-button').click()
    const panel = page.locator('.remote-settings')
    const verify = panel.getByRole('group', { name: 'Verify server fingerprint' })
    const start = panel.getByRole('button', { name: 'Start sharing' })
    const stop = panel.getByRole('button', { name: 'Stop listening' })
    const list = () => page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'trustedServers'))
    await open()
    await panel.getByText('Custom server', { exact: true }).click()
    await panel.getByRole('textbox', { name: 'Custom server' }).fill(address)
    await start.click()
    await expect(verify).toContainText('SHA256:' + pin)
    await verify.getByText('Cancel').click()
    await expect(start).toBeVisible()
    await expect(verify).toHaveCount(0)
    expect(await list()).toEqual([])
    await start.click()
    await expect(verify).toContainText(address)
    expect(registrations).toBe(0)
    server.setSecureContext(brokerCertificate(keys, '02'))
    await verify.getByText('Trust and remember').click()
    const invitation = 'electerm-remote://' + address + '/join/' + 'ab'.repeat(16)
    const pinned = invitation + '#sha256=' + pin
    await expect(panel.locator('.remote-quick-connect input').first()).toHaveValue(pinned)
    await expect(page.evaluate(item => window.pre.runGlobalAsync('remoteDesktop', 'forgetServer', null, item),
      { server: address, fingerprint: pin })).rejects.toThrow(/Disconnect/)
    await stop.click()
    await expect(panel.getByText('Trusted servers')).toBeVisible()
    server.setSecureContext(brokerCertificate(keys, '03'))
    await page.reload()
    await open()
    await start.click()
    await expect(panel.getByRole('status')).toHaveText('Waiting for connection')
    await stop.click()
    await expect(start).toBeVisible()
    server.setSecureContext(await certificate())
    await start.click()
    await expect(panel.getByRole('alert')).toContainText('Server fingerprint changed')
    expect(registrations).toBe(2)
    await panel.getByRole('button', { name: 'Forget' }).click()
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Forget' }).click()
    await expect.poll(list).toEqual([])
    await start.click()
    await expect(verify).toBeVisible()
    await verify.getByText('Cancel').click()
    expect(registrations).toBe(2)
    await page.reload()
    async function join (link) {
      await page.locator('.sidebar-bar .anticon-thunderbolt').click()
      const input = page.locator('.ant-popover:visible input')
      await input.fill(link)
      await input.press('Enter')
      const password = page.locator('.remote-wait:visible input')
      await password.fill('test password')
      await password.press('Enter')
    }
    // Keep warnings and actions reachable in a short split pane.
    async function checkShortPane (button) {
      await page.addStyleTag({ content: '.remote-session-viewport { flex: 0 0 140px; width: 320px; margin-inline: auto; }' })
      const viewport = page.locator('.remote-session-viewport:visible')
      await expect(viewport).toHaveCSS('overflow-y', 'auto')
      await button.scrollIntoViewIfNeeded()
      await expect(button).toBeInViewport()
    }
    await join(pinned)
    const wait = page.locator('.remote-wait:visible')
    await expect(wait.getByRole('alert')).toContainText('Server fingerprint changed')
    await checkShortPane(wait.getByRole('button', { name: /Retry/i }))
    expect(joins).toBe(0)
    expect(await list()).toEqual([])
    // A link authenticates just its own connection. An older link still
    // needs an explicit check in the viewer, even for the same address.
    server.setSecureContext(keys)
    await page.reload()
    await join(pinned)
    await expect(wait).toContainText('Invitation unavailable')
    expect(joins).toBe(1)
    expect(await list()).toEqual([])
    await page.reload()
    await join(invitation)
    const viewer = page.getByRole('group', { name: 'Verify server fingerprint' })
    await expect(viewer).toContainText('SHA256:' + pin)
    expect(joins).toBe(1)
    const approve = viewer.getByText('Trust and remember')
    await checkShortPane(approve)
    await approve.click()
    await expect.poll(() => joins).toBe(2)
    expect(await list()).toEqual([{ server: address, fingerprint: pin }])
  } finally {
    await app?.close()
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    server.close()
  }
}
