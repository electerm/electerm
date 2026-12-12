const { _electron: electron, test, expect } = require('@playwright/test')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  startTestSshServer, stopTestSshServer, HOST_KEY_PUBLIC, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

test('a main-frame reload releases SSH sessions even before their first port attachment', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-document-sessions-'))
  const server = await startTestSshServer({ port: 0 })
  let app
  try {
    const options = isolatedAppOptions(root)
    const port = server.address().port
    const sshDir = path.join(options.env.HOME, '.ssh')
    await fs.mkdir(sshDir, { recursive: true })
    await fs.writeFile(path.join(sshDir, 'known_hosts'), `[127.0.0.1]:${port} ${HOST_KEY_PUBLIC}\n`)
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)

    // These sessions have no saved UI tabs that might reopen automatically.
    const open = (uid, attach, shareFrom) => page.evaluate(async ({ uid, attach, shareFrom, port, username, password }) => {
      const session = await window.wsFetch({
        action: 'create-terminal',
        body: {
          type: 'ssh',
          shareFrom,
          host: '127.0.0.1',
          port,
          username,
          password,
          uid,
          tabId: uid,
          srcTabId: uid,
          term: 'xterm-256color',
          rows: 24,
          cols: 80
        }
      })
      if (attach) {
        const socket = window.et.openSessionSocket(session, { route: 'terminals', id: uid })
        window.sessionForReload = socket
        await new Promise((resolve, reject) => {
          socket.onopen = resolve
          socket.onclose = event => reject(new Error(event.reason || 'Terminal closed before attachment'))
        })
      }
      return { pid: uid, token: session.shareToken }
    }, { uid, attach, shareFrom, port, username: TEST_USERNAME, password: TEST_PASSWORD })
    const source = await open('attached', true)
    await open('shared', false, source)
    await open('pending', false)
    expect(server._clients.size).toBe(2)

    await page.evaluate(() => window.history.pushState({}, '', '#same-document'))
    const reply = await page.evaluate(() => window.wsFetch({ action: 'exec-cmd', pid: 'attached', cmd: 'echo connected' }))
    expect(reply.stdout.trim()).toBe('connected')
    expect(await page.evaluate(() => window.sessionForReload.readyState)).toBe(1)
    expect(server._clients.size).toBe(2)

    await page.reload()
    await expect.poll(() => server._clients.size).toBe(0)
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await open('attached', true)
    expect(server._clients.size).toBe(1)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
