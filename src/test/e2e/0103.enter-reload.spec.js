const { _electron: electron, test, expect } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const { once } = require('node:events')
const { createServer } = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

async function checkNotice (pane) {
  const notice = pane.locator('.terminal-session-stopped')
  await expect(notice).toBeVisible()
  await expect(notice.locator('.session-rule')).toHaveCount(2)
  const actions = notice.locator('.terminal-session-actions button')
  await expect(actions).toHaveCount(2)
  const [retry, close] = await Promise.all([actions.first().boundingBox(), actions.last().boundingBox()])
  expect(retry.width).toBeGreaterThan(0)
  expect(retry.width).toBeCloseTo(close.width, 0)
  const area = await pane.boundingBox()
  const first = await notice.locator('.session-rule').first().boundingBox()
  const last = await notice.locator('.session-rule').last().boundingBox()
  expect(first.y).toBeGreaterThanOrEqual(area.y)
  expect(last.y + last.height).toBeLessThanOrEqual(area.y + area.height + 1)
  expect(retry.x).toBeGreaterThanOrEqual(area.x)
  expect(close.x + close.width).toBeLessThanOrEqual(area.x + area.width)
}

test('Enter retries a failed SSH connection and reconnects after a network drop', async () => {
  test.setTimeout(90000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-enter-'))
  const connections = []
  const server = new Server({
    hostKeys: [utils.generateKeyPairSync('ed25519').private]
  }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => ctx.accept())
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept?.())
      session.on('shell', accept => {
        const stream = accept()
        const connection = { client, stream, input: '' }
        connections.push(connection)
        stream.on('data', data => { connection.input += data })
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))

  const app = await electron.launch(isolatedAppOptions(root))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.waitForFunction(() => window.store.tabs.length && window.store.activeTabId)
    await page.evaluate(port => {
      window.store.setConfig({ autoReconnectTerminal: false })
      window.store.addTab({ type: 'ssh', host: '127.0.0.1', port, username: 'tester', password: 'test', enableSftp: false })
    }, port)
    const pane = page.locator('.term-wrap:not(.terminal-not-active)')
    const stopped = pane.locator('.terminal-session-stopped')
    await expect(stopped).toBeVisible({ timeout: 20000 })
    await expect(stopped.getByRole('button', { name: 'Retry' })).toHaveAttribute('title', /alt\+r.*Enter/i)
    await expect(stopped.getByRole('button', { name: 'Close' })).toHaveAttribute('title', /alt\+w/i)
    await checkNotice(pane)

    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    // Modified, composing and held keys must leave the stopped tab in place.
    const failedTab = await page.evaluate(() => window.store.activeTabId)
    await page.keyboard.press('Shift+Enter')
    for (const extra of [{ isComposing: true }, { repeat: true }]) {
      await page.evaluate(extra => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {
        key: 'Enter', bubbles: true, cancelable: true, ...extra
      })), extra)
    }
    expect(await page.evaluate(() => window.store.activeTabId)).toBe(failedTab)
    // Press the key wherever the failed connection naturally left focus.
    await page.keyboard.press('Enter')
    const trust = page.getByRole('button', { name: 'Trust and Save' })
    await expect(trust).toBeVisible({ timeout: 15000 })
    // Keep the SSH shell running while the first renderer attachment is pending.
    await app.evaluate(({ BrowserWindow }) => {
      const frame = BrowserWindow.getAllWindows()[0].webContents.mainFrame
      const postMessage = frame.postMessage
      frame.postMessage = function (name, message, ports) {
        if (name !== 'session-port') return postMessage.call(this, name, message, ports)
        frame.postMessage = postMessage
        global.releaseTerminalPort = () => postMessage.call(this, name, message, ports)
      }
    })
    await trust.click()
    await expect(stopped).toHaveCount(0)
    await expect.poll(() => connections.length).toBe(1)
    await expect.poll(() => app.evaluate(() => !!global.releaseTerminalPort)).toBe(true)
    const input = pane.locator('.xterm-helper-textarea')
    await expect(pane.locator('.loading-wrapper')).toBeVisible()
    expect(await page.evaluate(() => window.store.tabs.find(t => t.id === window.store.activeTabId).status)).not.toBe('success')
    await input.evaluate(el => el.focus())
    await expect(input).not.toBeFocused()
    await app.evaluate(() => global.releaseTerminalPort())
    await expect(input).toBeFocused()
    await page.keyboard.type('before-drop')
    await expect.poll(() => connections[0].input).toBe('before-drop')

    // Fill the screen and leave the cursor above the last row, as a TUI can.
    connections[0].stream.write('output\r\n'.repeat(100) + 'last line\x1b[2A')
    await page.waitForFunction(() => window.refs.get('term-' + window.store.activeTabId).getTerminalBufferText().includes('last line'))
    connections[0].client.end()
    await expect(stopped).toBeVisible({ timeout: 15000 })
    await expect(stopped).toContainText(/terminal connection lost/i)
    await checkNotice(pane)
    const screen = await pane.locator('.xterm-screen').boundingBox()
    expect((await stopped.boundingBox()).y).toBeGreaterThanOrEqual(screen.y + screen.height - 1)
    const output = await page.evaluate(() => {
      const ref = window.refs.get('term-' + window.store.activeTabId)
      ref.term.scrollLines(-5)
      return [ref.getTerminalBufferText(), ref.getSelectableBufferText(), ref.serializeAddon.serialize()]
    })
    for (const text of output) {
      expect(text).toContain('last line')
      expect(text).not.toMatch(/terminal connection lost|=====/i)
    }
    await expect(stopped).toBeHidden()
    await page.evaluate(() => window.refs.get('term-' + window.store.activeTabId).term.scrollToBottom())
    await checkNotice(pane)
    await page.keyboard.press('Enter')
    await expect.poll(() => connections.length, { timeout: 10000 }).toBe(2)
    await expect(stopped).toHaveCount(0)
    await expect(input).toBeFocused()
    await page.keyboard.type('after-drop')
    await expect.poll(() => connections[1].input).toBe('after-drop')

    // The alternate screen has no scrollback. Keep its last row intact.
    connections[1].stream.write('\x1b[?1049h\x1b[999;1Halternate tail')
    await page.waitForFunction(() => window.refs.get('term-' + window.store.activeTabId).getTerminalBufferText().includes('alternate tail'))
    connections[1].client.end()
    await expect(stopped).toBeVisible({ timeout: 15000 })
    await checkNotice(pane)
    const alternate = await pane.locator('.xterm-screen').boundingBox()
    expect((await stopped.boundingBox()).y).toBeGreaterThanOrEqual(alternate.y + alternate.height - 1)
    // Enter on the inline Close button must still close this tab.
    await stopped.getByRole('button', { name: /Close/i }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.store.tabs.some(t => t.type === 'ssh'))).toBe(false)
  } finally {
    await app.close()
    for (const { client } of connections) client.end()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a failed automatic retry keeps its actions in split, touch and fullscreen layouts', async () => {
  // End every attempt before the SSH handshake completes.
  const server = createServer(socket => socket.destroy())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    await page.setViewportSize({ width: 720, height: 640 })
    const id = await page.evaluate(port => {
      const { store } = window
      store.setLayout('c2', false)
      store.setConfig({ autoReconnectTerminal: true })
      return store.addTab({
        type: 'ssh',
        host: '127.0.0.1',
        port,
        username: 'tester',
        password: 'test',
        authType: 'password',
        enableSftp: true,
        autoReConnect: 1
      }, undefined, 1)
    }, server.address().port)
    const pane = page.locator('.session-current .term-wrap')
    const stopped = pane.locator('.terminal-session-stopped')
    const cancel = stopped.getByRole('button', { name: 'Cancel' })
    await expect(cancel).toBeVisible({ timeout: 15000 })
    await checkNotice(pane)
    await cancel.click()
    await expect(cancel).toHaveCount(0)
    await checkNotice(pane)
    expect(await page.evaluate(id => window.refs.get('term-' + id).timers.reconnectTimer, id)).toBeNull()

    await page.evaluate(() => {
      window.store.setConfig({ autoReconnectTerminal: false })
      window.store.setLayout('c1')
      window.store.isTouchDevice = true
    })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.waitForFunction(() => window.store.width === 320)
    await expect(page.locator('.session-current .mobile-context-menu-toggle')).toBeVisible()
    await checkNotice(pane)

    // The notice stays with its own pane in fullscreen.
    await page.evaluate(() => window.store.toggleSessFullscreen(true))
    await expect(page.locator('.fullscreen .session-current .term-wrap')).toBeVisible()
    await checkNotice(pane)
    await stopped.getByRole('button', { name: 'Retry' }).click()
    await expect.poll(() => page.evaluate(() => window.store.activeTabId)).not.toBe(id)
    await expect(stopped).toBeVisible({ timeout: 15000 })
    await page.evaluate(() => window.store.toggleSessFullscreen(false))
    await checkNotice(pane)
    const retried = await page.evaluate(() => window.store.activeTabId)
    await page.keyboard.press('Alt+r')
    await expect.poll(() => page.evaluate(() => window.store.activeTabId)).not.toBe(retried)
    await expect(stopped).toBeVisible({ timeout: 15000 })
    await stopped.getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => page.evaluate(() => window.store.currentTab?.type === 'ssh')).toBe(false)
  } finally {
    await app?.close()
    server.close()
  }
})
