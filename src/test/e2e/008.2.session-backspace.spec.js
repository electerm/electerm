const { test, expect, _electron: electron } = require('@playwright/test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('the session menu changes Backspace locally and restores the global default', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-backspace-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    const more = page.locator('.session-current .session-more-toggle')
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.socket)
    await page.setViewportSize({ width: 1200, height: 800 })
    const firstTab = await page.evaluate(() => window.store.activeTabId)
    async function readBackspace () {
      // Capture the bytes where they leave the terminal, before the shell
      // interprets them according to its own erase setting.
      const capture = await page.evaluateHandle(() => {
        const { term, socket } = window.refs.get('term-' + window.store.activeTabId)
        const bytes = []
        const send = socket.send
        socket.send = data => bytes.push(data)
        term.focus()
        return { bytes, restore: () => { socket.send = send } }
      })
      try {
        await page.keyboard.press('Backspace')
        await page.keyboard.press('Shift+Backspace')
        return await capture.evaluate(c => c.bytes)
      } finally {
        await capture.evaluate(c => c.restore())
        await capture.dispose()
      }
    }

    await more.click()
    await page.getByRole('radio', { name: /^BS / }).click()
    expect(await readBackspace()).toEqual(['\x08', '\x7f'])
    expect(await page.evaluate(() => window.store.config.backspaceMode)).toBe('^?')

    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => id !== window.store.activeTabId &&
      !!window.refs.get('term-' + window.store.activeTabId)?.socket, firstTab)
    expect(await readBackspace()).toEqual(['\x7f', '\x08'])

    await page.locator(`.tabs .tab[data-id="${firstTab}"]`).click()
    await page.setViewportSize({ width: 375, height: 800 })
    await expect(more).toHaveClass(/mobile-control-toggle/)
    await more.click()
    await expect(page.getByRole('radio', { name: /^BS / })).toBeChecked()
    await page.locator('.session-menu-settings').getByRole('checkbox').click()
    await expect.poll(() => page.evaluate(() =>
      window.refs.get('term-' + window.store.activeTabId).term.modes.wraparoundMode
    )).toBe(false)

    await more.click()
    await page.getByRole('radio', { name: /\(\^\?\)/ }).click()
    expect(await readBackspace()).toEqual(['\x7f', '\x08'])
    await page.evaluate(() => window.store.setConfig({ backspaceMode: '^H' }))
    await more.click()
    await expect(page.getByRole('radio', { name: /\(\^H\)/ })).toBeChecked()
    await page.getByRole('radio', { name: /^DEL / }).click()
    expect(await readBackspace()).toEqual(['\x7f', '\x08'])
    expect(await page.evaluate(() => window.store.config.backspaceMode)).toBe('^H')
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
