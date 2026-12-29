const { _electron: electron, test, expect } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const appOptions = require('./common/app-options')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

test('a busy SSH tab drains stdout and stderr before exit without blocking another tab', async () => {
  const channels = []
  const server = await startTestSshServer({
    port: 0,
    rootDir: appOptions.env.TEMP,
    onShell: channel => channels.push(channel)
  })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const ids = []
    for (let i = 0; i < 2; i++) {
      const id = await page.evaluate(opts => window.store.addTab(opts), {
        type: 'ssh', host: '127.0.0.1', port, username: TEST_USERNAME, password: TEST_PASSWORD, enableSftp: false
      })
      await page.waitForFunction(id => window.refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData, id)
      ids.push(id)
    }
    expect(channels).toHaveLength(2)
    // Hold parser acknowledgements to reproduce a slow renderer deterministically.
    const reads = await page.evaluateHandle(ids => ids.map(id => {
      const pane = window.refs.get('term-' + id)
      const state = { bytes: 0, pending: [] }
      const drain = pane.socket.onTerminalDrain
      pane.socket.onTerminalDrain = done => drain(() => state.pending.push(done))
      state.release = () => {
        pane.socket.onTerminalDrain = drain
        state.pending.forEach(done => done())
      }
      pane.attachAddon.addDataTap(data => {
        state.bytes += data.length
        state.tail = ((state.tail || '') + data).slice(-100)
        if (data.endsWith('x')) state.echo = true
      })
      return state
    }), ids)
    const data = '12345678\r\n'.repeat(50000)
    const tail = 'err1 out2 err3 last line\r\n'
    for (const [i, channel] of channels.entries()) {
      await reads.evaluate((states, i) => { states[i].bytes = 0 }, i)
      const stream = i === 0 ? channel : channel.stderr
      // Exercise both the coalesced small-packet path and direct SSH frames.
      if (i === 0) {
        for (let start = 0; start < data.length; start += 8192) {
          stream.write(data.slice(start, start + 8192))
        }
      } else {
        stream.write(data)
      }
      // Both streams share one ordered SSH channel even while reads pause.
      channel.stderr.write('err1 ')
      channel.write('out2 ')
      channel.stderr.write('err3 ')
      channel.write('last line\r\n', () => { channel.exit(1); channel.end() })
      await page.waitForFunction(({ reads, i }) => reads[i].pending.length >= 2, { reads, i })
      if (i === 0) {
        const input = new Promise(resolve => channels[1].once('data', chunk => resolve(chunk.toString())))
        await page.evaluate(id => window.refs.get('term-' + id).term.focus(), ids[1])
        await page.keyboard.press('x')
        expect(await input).toBe('x')
        await page.waitForFunction(reads => reads[1].echo, reads)
      }
      // Two 64 KiB batches plus at most one 32 KiB packet of overshoot.
      expect(await reads.evaluate((states, i) => states[i].bytes, i)).toBeLessThanOrEqual(160 * 1024)
      await reads.evaluate((states, i) => states[i].release(), i)
      await page.waitForFunction(id => window.refs.get('term-' + id).sessionExit?.code === 1, ids[i])
      expect(await reads.evaluate((states, i) => states[i].bytes, i)).toBe(data.length + tail.length)
      const output = await reads.evaluate((states, i) => states[i].tail, i)
      expect(output.slice(-tail.length)).toBe(tail)
      await page.waitForFunction(id => {
        const pane = window.refs.get('term-' + id)
        const b = pane.term.buffer.active
        // The stopped-session notice can leave another empty row at the end.
        return [1, 2].some(offset =>
          b.getLine(b.baseY + b.cursorY - offset)?.translateToString(true) === 'err1 out2 err3 last line')
      }, ids[i])
    }
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

test('a late desktop terminal attachment receives the output and exit code of a finished shell', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-shell-exit-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const session = await page.evaluate(startDirectoryLocal => {
      const args = ['-c', 'echo final-output; echo done > shell-finished; exit 7']
      return window.wsFetch({
        action: 'create-terminal',
        body: {
          uid: crypto.randomUUID(),
          type: 'local',
          execMac: '/bin/bash',
          execMacArgs: args,
          execLinux: '/bin/sh',
          execLinuxArgs: args,
          execWindows: 'System32\\cmd.exe',
          execWindowsArgs: ['/d', '/c', 'echo final-output & echo done > shell-finished & exit /b 7'],
          startDirectoryLocal
        }
      })
    }, root)
    await expect.poll(() => fs.existsSync(path.join(root, 'shell-finished'))).toBe(true)
    // Let the worker handle the pty exit before requesting its first port.
    await new Promise(resolve => setTimeout(resolve, 300))
    const frames = await page.evaluate(session => new Promise(resolve => {
      const frames = []
      const socket = window.et.openSessionSocket(session, { route: 'terminals', id: session.pid })
      socket.onopen = () => frames.push('open')
      socket.onmessage = ({ data }) => frames.push(typeof data === 'string' ? JSON.parse(data) : new TextDecoder().decode(data))
      socket.onclose = ({ code }) => resolve([...frames, code])
    }), session)
    expect(frames[0]).toBe('open')
    expect(frames.slice(1, -2).join('')).toContain('final-output')
    expect(frames.at(-2)).toMatchObject({ action: 'session-exit', known: true, code: 7 })
    expect(frames.at(-1)).toBe(1000)
  } finally {
    await app?.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
