const { test, expect, _electron: electron } = require('@playwright/test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const appOptions = require('./common/app-options')

test('local path follow preserves pending input and follows cd from an idle prompt', async () => {
  test.skip(process.platform === 'win32', 'Windows PowerShell installs integration when the shell starts')
  const dir = mkdtempSync(join(tmpdir(), 'et-follow-'))
  let app
  try {
    app = await electron.launch({
      ...appOptions,
      args: [...appOptions.args.filter(arg => !arg.startsWith('--user-data-dir=')), '--user-data-dir=' + join(dir, 'profile')],
      env: { ...appOptions.env, HOME: dir, ZDOTDIR: dir, TMPDIR: dir, DATA_PATH: join(dir, 'data') }
    })
    const page = await app.firstWindow()
    const follow = page.locator('.session-current .sftp-follow-ssh-icon')
    const send = input => page.evaluate(data => {
      window.refs.get('term-' + window.store.activeTabId).attachAddon.sendToServer(data)
    }, input)
    const lastLine = () => page.evaluate(() => window.store.mcpGetTerminalOutput({ lines: 1 }).output)
    await page.waitForFunction(() => {
      const term = window.refs?.get('term-' + window.store?.activeTabId)
      return term?.attachAddon?.hasReceivedInitialData && !term.startupQueue.running &&
        /[#$%]\s*$/.test(window.store.mcpGetTerminalOutput({ lines: 1 }).output)
    })

    await send('echo pending')
    await expect.poll(lastLine).toContain('echo pending')
    await follow.click()
    await page.waitForFunction(() => {
      const term = window.refs.get('term-' + window.store.activeTabId)
      return term.props.sftpPathFollowSsh && !term.startupQueue.running
    })
    await expect.poll(lastLine).toContain('echo pending')
    expect(await page.evaluate(() => window.refs.get('term-' + window.store.activeTabId).startupQueue.shellInjected)).toBe(false)
    await follow.click()
    await send('\x03') // Cancel the unfinished command and return to a fresh prompt.
    await expect.poll(lastLine).toMatch(/[#$%]\s*$/)

    await follow.click()
    // No keystroke between enabling follow and receiving the shell's cwd.
    await page.waitForFunction(() => window.refs.get('sftp-' + window.store.activeTabId)?.props.cwd)
    await send('cd /\r')
    await page.locator('.session-current .split-view-toggle').click()
    await expect(page.locator('.session-current .sftp-local-section .sftp-title input')).toHaveValue('/')
  } finally {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
