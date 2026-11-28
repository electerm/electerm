const { _electron: electron, test, expect } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const appOptions = require('./common/app-options')

test('desktop SSH tabs use independent ports and reattach to the same shell', async () => {
  test.setTimeout(90000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-ssh-port-'))
  fs.mkdirSync(path.join(root, 'home'))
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
    app = await electron.launch({
      ...appOptions,
      env: { ...appOptions.env, HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), DATA_PATH: path.join(root, 'data') }
    })
    const page = await app.firstWindow()
    const open = username => page.evaluate(({ username, port }) => {
      window.store.addTab({ type: 'ssh', host: '127.0.0.1', username, port, password: 'test', enableSftp: false })
      return window.store.activeTabId
    }, { username, port: server.address().port })
    const screen = id => page.evaluate(id => {
      const buffer = window.refs.get('term-' + id)?.term?.buffer.active
      if (!buffer) return ''
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true)).join('\n')
    }, id)
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    // Interpose a real channel on the first attachment so both peers observe
    // an unexpected port close, independently of the tab's explicit close.
    await app.evaluate(({ BrowserWindow, MessageChannelMain }) => {
      const frame = BrowserWindow.getAllWindows()[0].webContents.mainFrame
      const postMessage = frame.postMessage
      frame.postMessage = function (name, message, ports) {
        if (name !== 'terminal-port') return postMessage.call(this, name, message, ports)
        frame.postMessage = postMessage
        const [worker] = ports
        const { port1, port2 } = new MessageChannelMain()
        worker.on('message', e => port1.postMessage(e.data))
        port1.on('message', e => worker.postMessage(e.data))
        worker.start()
        port1.start()
        global.dropTestAttachment = () => {
          worker.close()
          port1.close()
        }
        postMessage.call(this, name, message, [port2])
      }
    })
    const first = await open('first')
    await page.getByRole('button', { name: 'Trust and Save' }).click({ timeout: 15000 })
    await expect.poll(() => screen(first), { timeout: 15000 }).toContain('ready-first')
    const second = await open('second')
    await expect.poll(() => screen(second)).toContain('ready-second')
    expect(await page.evaluate(ids => ids.map(id => {
      const socket = window.refs.get('term-' + id).socket
      return socket.readyState === WebSocket.OPEN && !(socket instanceof WebSocket)
    }), [first, second])).toEqual([true, true])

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
  } finally {
    await app?.close()
    for (const client of clients) client.end()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(root, { recursive: true, force: true })
  }
})
