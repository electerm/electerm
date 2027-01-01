const { _electron: electron, test, expect } = require('@playwright/test')
const { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test.skip(process.platform !== 'darwin', 'requires macOS local zsh prompt')

async function terminalText (page, id) {
  return page.evaluate(id => {
    const buffer = window.refs.get('term-' + id)?.term?.buffer?.active
    if (!buffer) return ''
    // A longer temp root can wrap the command or pwd output across rows.
    // Keep trailing spaces inside the line and trim only at a hard break.
    let text = ''
    for (let y = 0; y < buffer.length; y++) {
      const row = buffer.getLine(y)
      if (y && !row?.isWrapped) text += '\n'
      text += row?.translateToString(!buffer.getLine(y + 1)?.isWrapped) || ''
    }
    return text
  }, id)
}

const promptLines = text => text
  .split('\n')
  .map(line => line.trim())
  .filter(line => line.endsWith('Downloads %'))

// Record writes after the first prompt so failures show who drew another line:
// injection command, suppression start/end, and \r\n prompt redraw order.
async function traceStartupWrites (page, id) {
  await page.evaluate(id => {
    window.__startupTrace = []
    const startedAt = Date.now()
    const timer = setInterval(() => {
      const addon = window.refs.get('term-' + id)?.attachAddon
      if (!addon) {
        if (Date.now() - startedAt > 10000) clearInterval(timer)
        return
      }
      clearInterval(timer)
      if (addon.__startupTraceInstalled) return
      addon.__startupTraceInstalled = true
      for (const method of ['_sendData', 'startOutputSuppression', 'stopOutputSuppression', '_enqueueWrite']) {
        const original = addon[method]
        if (typeof original !== 'function') continue
        addon[method] = function (...args) {
          window.__startupTrace.push({
            method,
            args: args.map(arg => typeof arg === 'string' ? arg.slice(0, 200) : arg),
            at: Date.now()
          })
          return original.apply(this, args)
        }
      }
    }, 5)
  }, id)
}

async function launchInDirectory ({ config = {}, profileChangesCwd = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'electerm-cwd-ui-'))
  const options = isolatedAppOptions(root)
  const downloads = join(root, 'home', 'Downloads')
  mkdirSync(downloads)
  writeFileSync(join(root, 'home', '.zshrc'),
    (profileChangesCwd ? 'cd -- ' + JSON.stringify(join(root, 'home')) + '\n' : '') +
    // Use a longer prompt similar to the reported screenshot.
    "PROMPT='%n@%m %1~ %% '\n")
  const app = await electron.launch(options)
  const page = await app.firstWindow()
  await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
  const id = await page.evaluate(({ config, downloads }) => {
    // store.config is a deep-copy getter; use setConfig to update _config.
    window.store.setConfig({
      showCmdSuggestions: config.showCmdSuggestions === true,
      restoreTerminalSessionOnReload: config.restoreTerminalSessionOnReload === true,
      sftpPathFollowSsh: config.sftpPathFollowSsh === true
    })
    return window.store.addTab({
      type: 'local',
      title: 'Downloads cwd regression',
      execMac: '/bin/zsh',
      execMacArgs: [],
      startDirectoryLocal: downloads
    })
  }, { config, downloads })
  expect(id).toBeTruthy()
  await traceStartupWrites(page, id)
  return { app, page, id, root, downloads }
}

async function waitForStartupSettled (page, id, { expectIntegration = false } = {}) {
  await page.waitForFunction(id => {
    const terminal = window.refs.get('term-' + id)
    const queue = terminal?.startupQueue
    return !!queue && !queue.running && queue.promptReadyAddon === terminal.attachAddon
  }, id, { timeout: 20000 })
  if (expectIntegration) {
    await expect.poll(() => page.evaluate(id => {
      return window.refs.get('term-' + id)?.startupQueue?.shellInjected === true
    }, id), { timeout: 15000 }).toBe(true)
  }
  // Let xterm parse the last queued writes and any prompt redraw.
  await page.waitForTimeout(600)
}

async function closeApp (app, root) {
  await app?.close().catch(() => {})
  rmSync(root, { recursive: true, force: true })
}

for (const { name, config } of [
  { name: 'all enhancements off', config: {} },
  { name: 'session restore on', config: { restoreTerminalSessionOnReload: true } },
  { name: 'command suggestions on', config: { showCmdSuggestions: true } },
  {
    name: 'all enhancements on',
    config: { showCmdSuggestions: true, restoreTerminalSessionOnReload: true, sftpPathFollowSsh: true }
  }
]) {
  test(`local Downloads startup shows exactly one prompt with ${name}`, async () => {
    const { app, page, id, root } = await launchInDirectory({ config })
    try {
      await waitForStartupSettled(page, id, {
        expectIntegration: config.showCmdSuggestions === true || config.restoreTerminalSessionOnReload === true
      })
      // Do not type anything: this is the full startup screen the user sees.
      const text = await terminalText(page, id)
      const trace = await page.evaluate(() => window.__startupTrace || [])
      await page.screenshot({ path: test.info().outputPath(`startup-${config.showCmdSuggestions ? 'suggest' : 'plain'}.png`) })
      console.log(JSON.stringify({ name, text, trace }))
      expect(promptLines(text)).toHaveLength(1)
      expect(text).not.toContain('cd --')
      expect(text).not.toContain('local-cwd-response')
    } finally {
      await closeApp(app, root)
    }
  })
}

test('profile that changes cwd still restores the saved local directory', async () => {
  const { app, page, id, root, downloads } = await launchInDirectory({ profileChangesCwd: true })
  try {
    await waitForStartupSettled(page, id)
    await expect.poll(() => terminalText(page, id)).toContain("cd -- '" + downloads + "'")
    const text = await terminalText(page, id)
    await page.screenshot({ path: test.info().outputPath('startup-profile-restore.png') })
    expect(promptLines(text)).toHaveLength(1)
    expect(text).toContain("cd -- '" + downloads + "'")
    await page.evaluate(id => window.refs.get('term-' + id).term.focus(), id)
    await page.keyboard.type("printf '__cwd_check__%s\\n' \"$(pwd -P)\"")
    await page.keyboard.press('Enter')
    await expect.poll(() => terminalText(page, id)).toContain('__cwd_check__' + realpathSync(downloads))
  } finally {
    await closeApp(app, root)
  }
})
