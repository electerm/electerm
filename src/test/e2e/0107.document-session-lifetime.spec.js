const { _electron: electron, test, expect } = require('@playwright/test')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const appOptions = require('./common/app-options')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, HOST_KEY_PUBLIC, TEST_USERNAME, TEST_PASSWORD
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

test('moving one shared SSH tab keeps its shell and connection after the source window closes', async () => {
  const received = []
  const shells = []
  const server = await startTestSshServer({
    port: 0,
    rootDir: appOptions.env.TEMP,
    onShell (channel) {
      shells.push(channel)
      const index = received.push('') - 1
      channel.on('data', bytes => { received[index] += bytes.toString() })
    }
  })
  let connections = 0
  server.on('connection', () => { connections++ })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const source = await app.firstWindow()
    await source.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const id = await source.evaluate(opts => window.store.addTab(opts), {
      type: 'ssh',
      host: '127.0.0.1',
      port,
      username: TEST_USERNAME,
      password: TEST_PASSWORD,
      enableSftp: false,
      triggers: [{
        id: 'once',
        mode: 'once',
        match: { value: 'send-once' },
        action: { value: 'one-reply' },
        sendEnter: false
      }, {
        id: 'split',
        mode: 'repeat',
        match: { value: 'cross-boundary' },
        action: { value: 'split-reply' },
        sendEnter: false
      }]
    })
    const share = page => page.evaluate(id => {
      window.store.duplicateTab(id, true)
      return window.store.activeTabId
    }, id)
    const probe = async (page, tabId, index, marker) => {
      await page.waitForFunction(id => {
        const pane = window.refs?.get('term-' + id)
        return pane?.socket?.attached && pane.attachAddon && !pane.startupQueue.running
      }, tabId)
      // The fixture echoes every character. Ctrl+C clears the line so
      // nothing is executed, even when probing the same shell twice.
      await page.evaluate(({ tabId, marker }) => {
        window.refs.get('term-' + tabId).socket.send(marker + '\x03')
      }, { tabId, marker })
      await expect.poll(() => received[index]).toContain(marker)
      await expect.poll(() => page.evaluate(tabId => window.store.mcpGetTerminalOutput({ tabId }).output, tabId)).toContain(marker)
      expect(connections).toBe(1)
    }

    await probe(source, id, 0, 'original')
    // Before a remote handshake, the source still owns the selected files.
    expect(await source.evaluate(async id => {
      const client = window.refs.get('term-' + id).zmodemClient
      client.setMcpSelection({ files: ['pending-upload'] })
      try {
        return await window.store.moveTabToNewWindow(id)
      } finally {
        client.clearMcpSelection()
      }
    }, id)).toBe(false)
    expect(app.windows()).toHaveLength(1)
    const sibling = await share(source)
    await probe(source, sibling, 1, 'sibling')
    // A running PTY poll must finish here. An unpolled background job
    // follows the session. No command needs to run in the fixture.
    const activity = await source.evaluate(async id => {
      const { store } = window
      const pane = window.refs.get('term-' + id)
      const send = pane.attachAddon._sendData
      pane.attachAddon._sendData = () => {}
      try {
        const args = { tabId: id, command: 'true' }
        const poll = store.mcpExecuteCommandPty({ ...args, timeoutMs: 20 })
        const movedDuringPoll = await store.moveTabToNewWindow(id)
        await poll
        const { taskId } = store.mcpRunBackgroundCommand(args)
        return { movedDuringPoll, taskId, active: store.hasMcpTerminalActivity(id) }
      } finally {
        pane.attachAddon._sendData = send
      }
    }, id)
    expect(activity).toMatchObject({ movedDuringPoll: false, active: false })
    const tasks = page => page.evaluate(id => window.store.getMcpBackgroundTasks(id), id)
    const pending = await tasks(source)
    expect(pending).toMatchObject([{ id: activity.taskId, tabId: id, status: 'started' }])
    // Close the destination while the worker is buffering output. Delay
    // the snapshot in the source so the cancellation cannot race the claim.
    const cancelledWindow = app.waitForEvent('window')
    await source.evaluate(id => {
      const run = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name === 'offerTab') {
          window.pre.runGlobalAsync = run
          await new Promise(resolve => { window.releaseOffer = resolve })
        }
        return run(name, ...args)
      }
      window.cancelledMove = window.store.moveTabToNewWindow(id)
    }, id)
    const cancelled = await cancelledWindow
    await source.waitForFunction(() => window.releaseOffer, null, { timeout: 15000 })
    await expect(source.evaluate(taskId => window.store.mcpCleanupBackgroundTask({ taskId }),
      activity.taskId)).rejects.toThrow(/tab is moving/)
    // A suspended socket drops input. MCP must reject before attempting a
    // write, reporting success or waiting for a command that never started.
    const mcpWrite = method => source.evaluate(async ({ method, id }) => {
      const addon = window.refs.get('term-' + id)?.attachAddon
      const send = addon?._sendData
      if (addon) addon._sendData = () => { throw new Error('Unexpected terminal input') }
      try {
        return await window.store[method]({ tabId: id, command: 'true', timeoutMs: 0, minWait: 0, enabled: true })
      } finally {
        if (addon) addon._sendData = send
      }
    }, { method, id })
    for (const method of [
      'mcpSendTerminalCommand', 'mcpCancelTerminalCommand', 'mcpRunBackgroundCommand',
      'mcpExecuteCommandPty', 'mcpExecuteCommand', 'mcpWaitForTerminalIdle', 'mcpSetTerminalKeepalive'
    ]) {
      await expect(mcpWrite(method)).rejects.toThrow(/tab is moving/)
    }
    // A late file operation can originate on either side of a copy. The
    // original window must not accept a new job for a departing file pane.
    expect(await source.evaluate(({ id, sibling }) => {
      const { store } = window
      const attempts = ['tabId', 'localTabId', 'targetTabId'].map(key =>
        store.addTransferList([{ tabId: sibling, [key]: id }]))
      return [attempts, store.fileTransfers.length]
    }, { id, sibling })).toEqual([[false, false, false], 0])
    shells[0].write('during-move')
    const closing = cancelled.waitForEvent('close')
    await (await app.browserWindow(cancelled)).evaluate(win => win.close())
    await closing
    expect(await source.evaluate(() => {
      window.releaseOffer()
      return window.cancelledMove
    })).toBe(false)
    await probe(source, id, 0, 'resumed')
    expect(await tasks(source)).toEqual(pending)
    await expect.poll(() => source.evaluate(tabId => window.store.mcpGetTerminalOutput({ tabId }).output, id)).toContain('during-move')

    shells[0].write('send-once')
    await expect.poll(() => received[0]).toContain('one-reply')
    shells[0].write('cross-')
    await expect.poll(() => source.evaluate(tabId => window.store.mcpGetTerminalOutput({ tabId }).output, id)).toContain('cross-')
    // Output paused mid-command. A wait in the new window must still see
    // the original quiet period, even before more data reaches the socket.
    const running = page => page.evaluate(id => window.store.mcpGetTerminalStatus({ tabId: id }).isRunning, id)
    const feedAt = await source.evaluate(id => {
      window.refs.get('term-' + id)._notifyOnDataDebounced.flush()
      return window.store.tabActivity.get(id).at
    }, id)
    expect(await running(source)).toBe(true)
    const opened = app.waitForEvent('window')
    expect(await source.evaluate(id => window.store.moveTabToNewWindow(id), id)).toBe(true)
    await expect(mcpWrite('mcpSendTerminalCommand')).rejects.toThrow(/Tab not found/)
    const target = await opened
    await target.waitForFunction(id => {
      const pane = window.refs.get('term-' + id)
      return pane?.socket?.attached && pane.attachAddon && !pane.resumingMove
    }, id)
    expect(await running(target)).toBe(true)
    expect(await target.evaluate(id => window.store.tabActivity.get(id).at, id)).toBe(feedAt)
    expect(await target.evaluate(id => window.store.mcpWaitForTerminalIdle({
      tabId: id, timeout: 200, minWait: 0
    }), id)).toMatchObject({ timedOut: true, output: expect.stringContaining('cross-') })
    shells[0].write('boundary send-once')
    await expect.poll(() => received[0]).toContain('split-reply')
    await probe(source, sibling, 1, 'still-here')
    await probe(target, id, 0, 'moved')
    expect(await tasks(source)).toEqual([])
    expect(await tasks(target)).toEqual(pending)
    // A window that did not launch the widget must still respond to IPC
    // when it takes over a job. No MCP server is running in this test.
    const winId = await (await app.browserWindow(target)).evaluate(win => win.id)
    const response = await app.evaluate(({ BrowserWindow, ipcMain }, { winId, id }) => {
      const renderer = BrowserWindow.fromId(winId).webContents
      return new Promise(resolve => {
        const done = result => {
          clearTimeout(timer)
          ipcMain.removeListener('mcp-response', receive)
          resolve(result)
        }
        const timer = setTimeout(() => done(null), 3000)
        const receive = (event, reply) => {
          if (event.sender === renderer && reply.requestId === 'moved-job') done(reply.result)
        }
        ipcMain.on('mcp-response', receive)
        renderer.send('mcp-request', {
          requestId: 'moved-job',
          action: 'tool-call',
          data: { toolName: 'get_terminal_output', args: { tabId: id } }
        })
      })
    }, { winId, id })
    expect(response).toMatchObject({ tabId: id, output: expect.stringContaining('moved') })
    expect(received[0].match(/one-reply/g)).toHaveLength(1)
    expect(received).toHaveLength(2)

    const closed = source.waitForEvent('close')
    await source.evaluate(() => { window.pre.runGlobalAsync('closeApp', 'exit') })
    await closed
    await probe(target, id, 0, 'survived')
    const next = await share(target)
    await probe(target, next, 2, 'new-sibling')
    await target.evaluate(id => window.store.delTab(id), id)
    await probe(target, next, 2, 'last-shell')
    // The server only finishes logging out after the move. Keep the
    // original Ctrl+D deadline so its clean exit still closes this tab.
    const exitAt = await target.evaluate(id => {
      const pane = window.refs.get('term-' + id)
      pane.term.input('\x04')
      return pane.userTypeExitAt
    }, next)
    expect(exitAt).toBeGreaterThan(0)
    await expect.poll(() => received[2]).toContain('\x04')
    const loggingOut = app.waitForEvent('window')
    expect(await target.evaluate(id => window.store.moveTabToNewWindow(id), next)).toBe(true)
    const last = await loggingOut
    await last.waitForFunction(id => window.refs.get('term-' + id)?.socket?.attached, next)
    expect(await last.evaluate(id => window.refs.get('term-' + id).userTypeExitAt, next)).toBe(exitAt)
    shells[2].exit(0)
    shells[2].end()
    await expect.poll(() => last.evaluate(id => window.store.tabs.some(t => t.id === id), next)).toBe(false)
    await expect.poll(() => server._clients.size).toBe(0)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})
