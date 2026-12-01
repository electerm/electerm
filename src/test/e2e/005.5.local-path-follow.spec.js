const { test, expect, _electron: electron } = require('@playwright/test')
const { mkdirSync, mkdtempSync, realpathSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const appOptions = require('./common/app-options')

test('local Follow tracks nested shells and preserves pending input with a custom prompt', async () => {
  test.skip(!['linux', 'darwin'].includes(process.platform), 'Uses the foreground process of a local PTY')
  const dir = mkdtempSync(join(tmpdir(), 'et-follow-'))
  const childDir = join(dir, 'child dir')
  mkdirSync(childDir)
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

    await page.locator('.session-current .split-view-toggle').click()
    const pathField = page.locator('.session-current .sftp-local-section .sftp-title input')
    await send('cd /\r')
    // Launch a child with a different cwd and a prompt that has no special
    // meaning to the terminal. Enable Follow only after the child is waiting.
    await send(process.platform === 'darwin' ? 'zsh -f\r' : 'bash --noprofile --norc\r')
    await send('cd "$HOME/child dir" && PS1=\'[work] $ \'\r')
    await expect.poll(lastLine).toMatch(/^\[work\] \$\s*$/)
    await follow.click()
    await expect(pathField).toHaveValue(realpathSync(childDir))
    await send('exit\r')
    await expect(pathField).toHaveValue('/')
    await send('cd /tmp\r')
    await expect(pathField).toHaveValue(realpathSync('/tmp'))

    await follow.click()
    await send('cd "$HOME/child dir"\r')
    await send('echo pending')
    await expect.poll(lastLine).toContain('echo pending')
    await follow.click()
    await expect(pathField).toHaveValue(realpathSync(childDir))
    await expect.poll(lastLine).toContain('echo pending')
    await send('\x03')
    await send('cd /\r')
    await expect(pathField).toHaveValue('/')
    expect(await page.evaluate(() => window.refs.get('term-' + window.store.activeTabId).startupQueue.shellInjected)).toBe(false)
  } finally {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
