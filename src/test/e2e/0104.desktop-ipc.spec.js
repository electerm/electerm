const { _electron: electron, test, expect } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const { once } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { attachSftp } = require('../integration/lib/ssh-test-server')

// Proxy one attachment so the test can interrupt the port independently of
// an explicit close from the terminal or transfer UI.
function interposeSessionPort ({ BrowserWindow, MessageChannelMain }, dropAt) {
  const frame = BrowserWindow.getAllWindows()[0].webContents.mainFrame
  const postMessage = frame.postMessage
  frame.postMessage = function (name, message, ports) {
    if (name !== 'session-port') return postMessage.call(this, name, message, ports)
    frame.postMessage = postMessage
    const [worker] = ports
    const { port1, port2 } = new MessageChannelMain()
    global.dropTestAttachment = () => {
      worker.close()
      port1.close()
    }
    worker.on('message', e => port1.postMessage(e.data))
    port1.on('message', e => {
      if (dropAt === 'open' && e.data.type === 'open') return global.dropTestAttachment()
      worker.postMessage(e.data)
      if (dropAt === 'transfer-new' && e.data.type === 'data' && JSON.parse(e.data.data).action === 'transfer-new') {
        global.dropTestAttachment()
      }
    })
    worker.start()
    port1.start()
    postMessage.call(this, name, message, [port2])
  }
}

test('desktop control, shells, SFTP and downloads work with network WebSockets blocked', async () => {
  test.setTimeout(90000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-ssh-port-'))
  const remote = path.join(root, 'remote')
  fs.mkdirSync(remote)
  const contents = Buffer.from([0, 255, 19, 127, 128])
  fs.writeFileSync(path.join(remote, 'sample.bin'), contents)
  const clients = new Set()
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    let username
    clients.add(client)
    client.on('error', () => {})
    client.on('close', () => clients.delete(client))
    client.on('authentication', ctx => {
      username = ctx.username
      ctx.accept()
    })
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept?.())
      session.on('sftp', accept => attachSftp(accept(), remote))
      session.on('shell', accept => {
        const channel = accept()
        channel.write(`ready-${username}\r\n`)
        channel.on('data', bytes => channel.write(bytes))
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    const open = (username, fileOnly = false) => page.evaluate(({ username, port, fileOnly }) => {
      window.store.addTab({
        type: 'ssh', host: '127.0.0.1', username, port, password: 'test', startDirectory: '/', enableSftp: fileOnly, enableSsh: !fileOnly
      })
      return window.store.activeTabId
    }, { username, fileOnly, port: server.address().port })
    const screen = id => page.evaluate(id => {
      const buffer = window.refs.get('term-' + id)?.term?.buffer.active
      if (!buffer) return ''
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true)).join('\n')
    }, id)
    // Exercise startup as well as new sessions with real network WebSockets
    // disabled in Chromium, including requests made by the web worker.
    await page.waitForFunction(() => window.store?.configLoaded)
    await app.evaluate(({ BrowserWindow }) => {
      global.sessionWebSockets = []
      const { session } = BrowserWindow.getAllWindows()[0].webContents
      session.webRequest.onBeforeRequest((details, respond) => {
        const block = details.resourceType === 'webSocket'
        if (block) global.sessionWebSockets.push(new URL(details.url).pathname)
        respond({ cancel: block })
      })
    })
    await page.reload()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.socket?.readyState === WebSocket.OPEN)
    await app.evaluate(interposeSessionPort)
    const first = await open('first')
    await page.getByRole('button', { name: 'Trust and Save' }).click({ timeout: 15000 })
    await expect.poll(() => screen(first), { timeout: 15000 }).toContain('ready-first')
    const second = await open('second')
    await expect.poll(() => screen(second)).toContain('ready-second')
    // Exercise the application's wake handler while the SSH shells are live.
    await page.evaluate(() => window.et.commonWs.close())
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await page.waitForFunction(() => window.et.wsOpened)
    expect(await page.evaluate(id =>
      window.wsFetch({ action: 'resize-terminal', pid: id, cols: 99, rows: 33 }), first)).toBe('ok')

    await page.evaluate(id => {
      window.attachmentRestored = new Promise(resolve => {
        window.refs.get('term-' + id).socket.addEventListener('reattached', () => resolve(), { once: true })
      })
    }, first)
    await app.evaluate(() => global.dropTestAttachment())
    await page.evaluate(() => window.attachmentRestored)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('first-only-雪\r\n'), first)
    await expect.poll(() => screen(first)).toContain('first-only-雪')
    expect(await screen(second)).not.toContain('first-only-雪')
    await page.evaluate(id => window.store.delTab(id), first)
    await expect.poll(() => clients.size).toBe(1)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('still-running\r\n'), second)
    await expect.poll(() => screen(second)).toContain('still-running')

    await page.locator(`.tab[data-id="${second}"] div.tab-title`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'New Tab on Same Connection' }).click()
    const shared = await page.evaluate(() => window.store.activeTabId)
    expect(shared).not.toBe(second)
    await expect.poll(() => screen(shared)).toContain('ready-second')
    expect(clients.size).toBe(1)
    await page.evaluate(id => window.store.delTab(id), second)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('shared-still-running\r\n'), shared)
    await expect.poll(() => screen(shared)).toContain('shared-still-running')

    await page.evaluate(id => window.store.duplicateTab(id), shared)
    const duplicate = await page.evaluate(() => window.store.activeTabId)
    await expect.poll(() => screen(duplicate)).toContain('ready-second')
    expect(clients.size).toBe(2)
    await page.evaluate(id => window.store.delTab(id), duplicate)
    await expect.poll(() => clients.size).toBe(1)

    const files = await open('files', true)
    await expect(page.locator('.session-current .file-list.remote [title="sample.bin"]').first()).toBeVisible({ timeout: 15000 })
    const localPath = path.join(root, 'download.bin')
    await page.evaluate(({ tabId, localPath }) =>
      window.store.mcpSftpDownload({ tabId, remotePath: '/sample.bin', localPath }), { tabId: files, localPath })
    await expect.poll(() => fs.existsSync(localPath) && fs.readFileSync(localPath).equals(contents)).toBe(true)
    await expect.poll(() => page.evaluate(() => window.store.fileTransfers.length)).toBe(0)
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    for (const [stage, error] of [['open', 'Unable to open session channel'], ['transfer-new', 'Connection lost']]) {
      await app.evaluate(interposeSessionPort, stage)
      await page.evaluate(({ tabId, localPath }) =>
        window.store.mcpSftpDownload({ tabId, remotePath: '/sample.bin', localPath }), {
        tabId: files, localPath: path.join(root, stage + '.bin')
      })
      await expect(page.getByText(error, { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => window.store.fileTransfers.length)).toBe(0)
    }
    expect(pageErrors).toEqual([])
    // SFTP-only tabs reopen their file channel on the same authenticated
    // SSH connection. Closing the new tab must still release that connection.
    fs.mkdirSync(path.join(remote, 'folder'))
    fs.writeFileSync(path.join(remote, 'folder', 'inside.txt'), 'moved')
    await page.evaluate(id => window.refs.get('sftp-' + id).remoteList(false, '/folder'), files)
    await expect(page.locator('.session-current .file-list.remote [title="inside.txt"]').first()).toBeVisible()
    const localAddress = '.session-current .sftp-local-section .sftp-title input'
    const localFolder = await page.locator(localAddress).inputValue()
    expect(localFolder).toBeTruthy()
    // Only stub launching the external program. Cancelling the move must
    // leave its managed copy and the associated watcher in the source.
    const copy = await page.evaluate(async id => {
      const run = window.pre.runGlobalAsync
      let local
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name === 'openFileWithEditor') local = args[0]
        else return run(name, ...args)
      }
      try {
        const editors = window.refs.get('sftp-' + id).remoteEditors
        await editors.open({ path: '/folder', name: 'inside.txt', mode: 0o644 }, 'test-editor')
        return local
      } finally {
        window.pre.runGlobalAsync = run
      }
    }, files)
    const dialog = page.locator('dialog.custom-modal-wrap')
    const move = () => page.evaluate(id => window.store.moveTabToNewWindow(id), files)
    const cancelled = move()
    await expect(dialog).toContainText('external editors')
    await dialog.locator('.custom-modal-cancel-btn').click()
    expect(await cancelled).toBe(false)
    expect(fs.readFileSync(copy, 'utf8')).toBe('moved')
    const previous = [...clients]
    const opened = app.waitForEvent('window')
    const accepted = move()
    await dialog.locator('.custom-modal-ok-btn').click()
    expect(await accepted).toBe(true)
    const moved = await opened
    await expect(moved.locator('.session-current .file-list.remote [title="inside.txt"]').first()).toBeVisible()
    await expect(moved.locator('.session-current .sftp-remote-section .sftp-title input')).toHaveValue('/folder')
    await expect(moved.locator(localAddress)).toHaveValue(localFolder)
    expect([...clients].every(client => previous.includes(client))).toBe(true)
    expect(clients.size).toBe(2)
    await moved.evaluate(id => window.store.delTab(id), files)
    await expect.poll(() => clients.size).toBe(1)
    expect(await app.evaluate(() => global.sessionWebSockets)).toEqual([])
  } finally {
    await app?.close()
    for (const client of clients) client.end()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('VNC exchanges the RFB greeting through the global proxy', async () => {
  const proxy = http.createServer()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-vnc-proxy-'))
  let reply = ''
  const sockets = new Set()
  proxy.on('connect', (request, socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    // Other app traffic can use the global proxy during startup.
    if (request.url !== 'display.invalid:5901') return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    socket.on('data', data => { reply += data })
    socket.write('HTTP/1.1 200 OK\r\n\r\nRFB 003.008\n')
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(proxy => {
      window.store.updateConfig({ enableGlobalProxy: true, proxy })
      window.store.addTab({ type: 'vnc', host: 'display.invalid', port: 5901 })
    }, `http://127.0.0.1:${proxy.address().port}`)
    await expect.poll(() => reply, { timeout: 15000 }).toBe('RFB 003.008\n')
  } finally {
    await app?.close()
    for (const socket of sockets) socket.destroy()
    proxy.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
