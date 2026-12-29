const { _electron: electron, test, expect } = require('@playwright/test')
const { createServer } = require('node:net')
const { once } = require('node:events')
const { existsSync, mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { utils } = require('@electerm/ssh2')
const { fingerprint } = require('../../app/server/session-ssh/agent')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { currentTestRoot } = require('./common/launch-options')
const { closeApp } = require('./common/common')
const e = require('./common/lang')

function packet (value) {
  const bytes = Buffer.from(value)
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  return Buffer.concat([header, bytes])
}

test('earlier remote desktop hops inherit the final SSH hop’s agent setting', async () => {
  const options = isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'hop-agent-')))
  const app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => {
      const bookmark = {
        id: 'desktop',
        type: 'vnc',
        host: 'desktop.example',
        port: 5900,
        connectionHoppings: [
          { id: 'first', host: 'first.example', port: 22, useSshAgent: true },
          { id: 'middle', host: 'middle.example', port: 22 },
          { id: 'last', host: 'last.example', port: 22, useSshAgent: false }
        ]
      }
      window.store.addItem(bookmark, 'bookmarks')
      window.store.openBookmarkEdit(bookmark)
    })
    const form = page.locator('#vnc-form')
    await form.getByRole('tab', { name: e('connectionHopping'), exact: true }).click()
    const picker = { name: 'Keys / PKCS#11', exact: true }
    // An appended hop becomes the new SSH destination.
    await expect(form.getByRole('button', picker)).toBeEnabled()
    const edit = form.locator('.connection-hopping-table .anticon-edit')
    const modal = page.locator('.custom-modal-wrap:visible')
    await edit.first().click()
    await expect(modal.getByRole('button', picker)).toBeEnabled()
    await modal.locator('.custom-modal-close').click()
    // The first hop's explicit override must not carry over to the next edit.
    await edit.nth(1).click()
    await expect(modal.getByRole('button', picker)).toBeDisabled()
  } finally {
    await closeApp(app, __filename)
  }
})

test('loads and unloads a PKCS#11 card and saves only its fingerprint', async () => {
  test.skip(process.platform === 'win32' || !existsSync('/usr/bin/ssh-add'))
  const options = isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'card-')))
  const key = utils.parseKey(utils.generateKeyPairSync('ecdsa', { bits: 256 }).public)
  const library = '/test only/provider.so'
  const pin = 'fixture-pin'
  const operations = []
  let loaded = false
  // A local agent fixture receives real ssh-add requests. No provider is executed.
  const agent = createServer(socket => {
    let data = Buffer.alloc(0)
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      if (data.length < 4 || data.length < 4 + data.readUInt32BE()) return
      const type = data[4]
      if (type === 11) { // REQUEST_IDENTITIES
        const keys = loaded ? [packet(key.getPublicSSH()), packet('Test PIV')] : []
        socket.end(packet(Buffer.concat([Buffer.from([12, 0, 0, 0, Number(loaded)]), ...keys])))
      } else {
        operations.push(data.subarray(4))
        loaded = type === 20 // ADD_SMARTCARD_KEY
        socket.end(packet([6])) // SUCCESS
      }
    })
  })
  options.env.SSH_AUTH_SOCK = '/tmp/electerm-card-' + process.pid + '.sock'
  agent.listen(options.env.SSH_AUTH_SOCK)
  await once(agent, 'listening')
  let app
  try {
    app = await electron.launch(options)
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    })
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => {
      window.store.addItem({
        id: 'card', type: 'ssh', title: 'Card', host: 'example.test', username: 'user', useSshAgent: true
      }, 'bookmarks')
      window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === 'card'))
    })
    const form = page.locator('#ssh-form')
    const picker = form.getByRole('button', { name: 'Keys / PKCS#11', exact: true })
    await picker.click()
    const modal = page.getByRole('dialog', { name: 'SSH agent keys' })
    await modal.getByLabel('Card PIN').fill('cancelled')
    await modal.getByText('Load provider…', { exact: true }).click()
    await expect(modal.getByLabel('Card PIN')).toBeEnabled()
    await expect(modal.getByLabel('Card PIN')).toHaveValue('')
    expect(operations).toEqual([])
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ filePaths: [path] })
    }, library)
    await modal.getByLabel('Card PIN').fill(pin)
    await modal.getByText('Load provider…', { exact: true }).click()
    await expect(modal.getByText(fingerprint(key))).toBeVisible()
    await modal.getByText(fingerprint(key)).click()
    await form.locator('.bf-actions').getByText(e('save'), { exact: true }).click()
    await page.waitForFunction(() => window.store.bookmarks.find(b => b.id === 'card')?.agentIdentity)
    const saved = await page.evaluate(() => window.store.bookmarks.find(b => b.id === 'card'))
    expect(saved.agentIdentity).toBe(fingerprint(key))
    expect(JSON.stringify(saved)).not.toContain(pin)
    expect(JSON.stringify(saved)).not.toContain(library)
    await picker.click()
    await modal.getByText('Unload provider…', { exact: true }).click()
    await expect(modal.getByText('No supported keys found in this agent.')).toBeVisible()
    expect(operations).toEqual([
      Buffer.concat([Buffer.from([20]), packet(library), packet(pin)]),
      Buffer.concat([Buffer.from([21]), packet(library), packet('')])
    ])
  } finally {
    agent.close()
    if (app) await closeApp(app, __filename)
  }
})
