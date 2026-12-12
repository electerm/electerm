const { _electron: electron, test, expect } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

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
