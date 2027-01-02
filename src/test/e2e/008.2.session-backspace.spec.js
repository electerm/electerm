const { test, expect, _electron: electron } = require('@playwright/test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

async function readKeys (page, ...keys) {
  // Capture the bytes where they leave the terminal, before the shell
  // interprets them.
  const capture = await page.evaluateHandle(() => {
    const { term, socket } = window.refs.get('term-' + window.store.activeTabId)
    const bytes = []
    const send = socket.send
    socket.send = data => bytes.push(data)
    term.focus()
    return { bytes, restore: () => { socket.send = send } }
  })
  try {
    for (const key of keys) await page.keyboard.press(key)
    return await capture.evaluate(c => c.bytes)
  } finally {
    await capture.evaluate(c => c.restore())
    await capture.dispose()
  }
}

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
    await more.click()
    const backspace = page.getByRole('radiogroup', { name: /backspace/i })
    await expect(backspace.getByRole('radio')).toHaveCount(2)
    await expect(backspace.getByRole('radio', { name: /^DEL .*default/i })).toBeChecked()
    await backspace.getByRole('radio', { name: /^BS / }).click()
    expect(await readKeys(page, 'Backspace', 'Shift+Backspace')).toEqual(['\x08', '\x7f'])
    expect(await page.evaluate(() => window.store.config.backspaceMode)).toBe('^?')

    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => id !== window.store.activeTabId &&
      !!window.refs.get('term-' + window.store.activeTabId)?.socket, firstTab)
    expect(await readKeys(page, 'Backspace', 'Shift+Backspace')).toEqual(['\x7f', '\x08'])

    await page.locator(`.tabs .tab[data-id="${firstTab}"]`).click()
    await page.setViewportSize({ width: 375, height: 800 })
    await expect(more).toHaveClass(/mobile-control-toggle/)
    await more.click()
    await expect(page.getByRole('radio', { name: /^BS / })).toBeChecked()
    await page.getByRole('checkbox', { name: /disable wrap/i }).click()
    await expect.poll(() => page.evaluate(() =>
      window.refs.get('term-' + window.store.activeTabId).term.modes.wraparoundMode
    )).toBe(false)

    await more.click()
    await page.getByRole('radio', { name: /^DEL .*default/i }).click()
    expect(await readKeys(page, 'Backspace', 'Shift+Backspace')).toEqual(['\x7f', '\x08'])
    await page.evaluate(() => window.store.setConfig({ backspaceMode: '^H' }))
    await more.click()
    await expect(page.getByRole('radio', { name: /^BS .*default/i })).toBeChecked()
    await page.getByRole('radio', { name: /^DEL / }).click()
    expect(await readKeys(page, 'Backspace', 'Shift+Backspace')).toEqual(['\x7f', '\x08'])
    expect(await page.evaluate(() => window.store.config.backspaceMode)).toBe('^H')
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('detaching preserves keyboard and wrap settings without enabling broadcast', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-move-settings-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const source = await app.firstWindow()
    await source.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const more = source.locator('.session-current .session-more-toggle')
    await more.click()
    await source.getByRole('radio', { name: /^BS / }).click()
    await more.click()
    await source.getByRole('checkbox', { name: /disable wrap/i }).click()
    await source.locator('.terminal-footer-info .ant-select').click()
    await source.locator('.ant-select-item-option[title="GBK"]').click()
    await source.evaluate(() => window.refs.get('term-' + window.store.activeTabId).term.input('pending'))
    const opened = app.waitForEvent('window')
    const moved = await source.evaluate(() => window.store.moveTabToNewWindow(window.store.activeTabId))
    expect(moved).toBe(true)
    const target = await opened
    await target.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.socket?.attached)
    await expect(target.locator('.terminal-footer-info .ant-select')).toContainText('GBK')
    expect(await target.evaluate(() => {
      const term = window.refs.get('term-' + window.store.activeTabId)
      return term.attachAddon.decoder.encoding
    })).toBe('gbk')
    await readKeys(target, 'Control+d')
    expect(await target.evaluate(() => window.refs.get('term-' + window.store.activeTabId).isUserTypeExit())).toBe(false)
    await readKeys(target, 'Control+c', 'Control+d')
    expect(await target.evaluate(() => window.refs.get('term-' + window.store.activeTabId).isUserTypeExit())).toBe(true)
    expect(await readKeys(target, 'Backspace', 'Shift+Backspace')).toEqual(['\x08', '\x7f'])
    expect(await target.evaluate(() => window.refs.get('term-' + window.store.activeTabId).props.broadcastInput)).toBe(false)
    await target.locator('.session-current .session-more-toggle').click()
    const wrap = target.getByRole('checkbox', { name: /disable wrap/i })
    await expect(wrap).toBeChecked()
    await wrap.click()
    await expect.poll(() => target.evaluate(() =>
      window.refs.get('term-' + window.store.activeTabId).term.modes.wraparoundMode
    )).toBe(true)
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('mouse, suggestions and Shift+Enter follow each session’s choices', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-session-settings-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const firstTab = await page.evaluate(() => window.store.activeTabId)
    const more = page.locator('.session-current .session-more-toggle')
    const mouse = page.getByRole('checkbox', { name: /mouse.*alt/i })
    const suggestions = page.getByRole('checkbox', { name: /command suggestions/i })
    const shiftEnter = page.getByRole('radiogroup', { name: 'Shift+Enter' })
    const mouseRequiresAlt = () => page.evaluate(() =>
      window.refs.get('term-' + window.store.activeTabId).term.options.mouseEventsRequireAlt
    )

    await more.click()
    await mouse.click()
    await expect.poll(mouseRequiresAlt).toBe(true)
    await more.click()
    await suggestions.click()
    await page.keyboard.type('electerm-session-test')
    await expect(page.locator('.terminal-suggestions-wrap')).toBeVisible()
    await more.click()
    await suggestions.click()
    await expect(page.locator('.terminal-suggestions-wrap')).toBeHidden()

    await more.click()
    await expect(shiftEnter.getByRole('radio')).toHaveCount(3)
    await shiftEnter.getByRole('radio', { name: 'CRLF', exact: true }).click()
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\r\n'])
    await more.click()
    await suggestions.click()
    await page.keyboard.type('device')
    await expect(page.locator('.terminal-suggestions-wrap')).toBeVisible()
    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => id !== window.store.activeTabId &&
      !!window.refs.get('term-' + window.store.activeTabId)?.socket, firstTab)
    await expect(page.locator('.terminal-suggestions-wrap')).toBeHidden()
    expect(await mouseRequiresAlt()).toBe(false)
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\n'])

    await page.evaluate(() => window.store.setConfig({ shiftEnterMode: '\\t!', mouseEventsRequireAlt: true }))
    await expect.poll(mouseRequiresAlt).toBe(true)
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\t!'])
    await page.locator('.tabs .tab[data-id="' + firstTab + '"]').click()
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\r\n'])
    await more.click()
    await shiftEnter.getByRole('radio', { name: /^default$/i }).click()
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\t!'])
    await more.click()
    await page.getByRole('button', { name: /reset.*mouse/i }).click()
    await page.evaluate(() => window.store.setConfig({ mouseEventsRequireAlt: false, shiftEnterMode: '\\r' }))
    await expect.poll(mouseRequiresAlt).toBe(false)
    expect(await readKeys(page, 'Shift+Enter')).toEqual(['\r'])
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('keyword highlighting updates open terminals and respects per-session overrides', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-highlight-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => window.store.setConfig({ keywords: [] }))
    async function openTerminal () {
      const previous = await page.evaluate(() => window.store.activeTabId)
      await page.evaluate(() => window.store.addTab())
      await page.waitForFunction(id => id !== window.store.activeTabId &&
        window.refs.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData, previous)
      return page.evaluate(() => window.store.activeTabId)
    }
    async function checkOutput (id, line, color) {
      // The first PTY bytes can arrive before the highlighting addon loads.
      // Check a newly parsed write on each attempt.
      await expect.poll(() => page.evaluate(async ({ id, line }) => {
        const { term } = window.refs.get('term-' + id)
        await new Promise(resolve => term.write('\r\n\x1b[0m' + line + '\r\n', resolve))
        const buffer = term.buffer.active
        for (let y = buffer.length - 1; y >= 0; y--) {
          const row = buffer.getLine(y)
          if (row.translateToString(true) === line) return row.getCell(0).getFgColor()
        }
      }, { id, line })).toBe(color)
    }
    const first = await openTerminal()
    const more = page.locator('.session-current .session-more-toggle')
    const toggle = page.getByRole('checkbox', { name: /turn off keyword highlighting/i })
    await checkOutput(first, 'MATCH before', -1)
    await page.evaluate(() => window.store.setConfig({ keywords: [{ keyword: 'MATCH', color: 'red' }] }))
    await checkOutput(first, 'MATCH initial', 1)
    await more.click()
    await toggle.check()
    await checkOutput(first, 'MATCH disabled', -1)
    const second = await openTerminal()
    await checkOutput(second, 'MATCH other session', 1)
    await page.evaluate(() => window.store.setConfig({ keywords: [{ keyword: 'MATCH', color: 'green' }] }))
    await checkOutput(second, 'MATCH edited', 2)
    await checkOutput(first, 'MATCH still disabled', -1)
    await page.locator(`.tabs .tab[data-id="${first}"]`).click()
    await more.click()
    await expect(toggle).toBeChecked()
    await toggle.uncheck()
    await checkOutput(first, 'MATCH restored', 2)
    await page.evaluate(() => window.store.setConfig({ keywords: [] }))
    await checkOutput(first, 'MATCH cleared', -1)
    await checkOutput(second, 'MATCH cleared', -1)
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('session help opens the English guide in both English and Chinese', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-session-help-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    const opened = await page.evaluateHandle(() => {
      const urls = []
      window.pre.openExternal = url => urls.push(url)
      return urls
    })
    const urls = [
      'https://docs.electerm.org/terminal/#disable-wrapping',
      'https://docs.electerm.org/terminal/#highlight-keywords-with-regular-expressions',
      'https://docs.electerm.org/terminal/#command-suggestions',
      'https://electerm.org/blogs/mouse-events-require-alt/',
      'https://docs.electerm.org/terminal/#backspace-sequence',
      'https://docs.electerm.org/terminal/#shift-and-enter'
    ]
    const menu = page.locator('.session-menu-settings:visible')
    for (const [language, width] of [['en_us', 1200], ['zh_cn', 375]]) {
      await page.evaluate(language => window.store.setConfig({ language }), language)
      await page.setViewportSize({ width, height: 800 })
      if (!await menu.isVisible()) await page.locator('.session-current .session-more-toggle').click()
      const helpIcons = menu.getByRole('img', { name: 'question-circle' })
      await expect(helpIcons).toHaveCount(urls.length)
      const checked = await menu.locator('input:checked').count()
      for (const [i, url] of urls.entries()) {
        const icon = helpIcons.nth(i)
        if (width === 375) {
          await icon.dispatchEvent('touchstart')
          await icon.dispatchEvent('touchend')
        } else {
          await icon.hover()
        }
        await page.getByRole('tooltip').locator('a[href="' + url + '"]').click()
      }
      expect(await opened.evaluate(urls => urls.splice(0))).toEqual(urls)
      expect(await menu.locator('input:checked').count()).toBe(checked)
    }
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('switching tabs from an open settings menu dismisses it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-settings-tab-switch-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.socket)
    const tabA = await page.evaluate(() => window.store.activeTabId)
    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => window.store.activeTabId !== id &&
      !!window.refs.get('term-' + window.store.activeTabId)?.socket, tabA)
    const tabB = await page.evaluate(() => window.store.activeTabId)
    await page.locator(`.tabs .tab[data-id="${tabA}"]`).click()
    const more = page.locator('.session-current .session-more-toggle')
    await more.click()
    const bs = page.getByRole('radio', { name: /^BS / })
    await expect(bs).toBeVisible()
    await page.keyboard.press('Control+Tab')
    await page.waitForFunction(id => window.store.activeTabId === id, tabB)
    await expect(bs).toBeHidden()
    await more.click()
    await bs.click()
    expect(await readKeys(page, 'Backspace')).toEqual(['\x08'])
    expect(await page.evaluate(() => window.store.activeTabId)).toBe(tabB)
    await page.locator(`.tabs .tab[data-id="${tabA}"]`).click()
    await expect(bs).toBeHidden()
    expect(await readKeys(page, 'Backspace')).toEqual(['\x7f'])
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('returning to a tab restores its pending password picker', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-password-tab-switch-'))
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabA = await page.evaluate(() => {
      window.store.bookmarks.push({ id: 'picker-fixture', host: 'fixture.example', username: 'tester', password: 'test-only' })
      return window.store.activeTabId
    })
    const more = page.locator('.session-current .session-more-toggle')
    await more.click()
    await page.getByRole('checkbox', { name: /command suggestions/i }).click()
    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => window.store.activeTabId !== id &&
      !!window.refs.get('term-' + window.store.activeTabId)?.socket, tabA)
    const tabB = await page.evaluate(() => window.store.activeTabId)
    const first = page.locator(`.tabs .tab[data-id="${tabA}"]`)
    const second = page.locator(`.tabs .tab[data-id="${tabB}"]`)
    const picker = page.locator('.terminal-suggestions-wrap .suggestion-hint').filter({ hasText: 'tester@fixture.example' })
    await page.evaluate(id => window.refs.get('term-' + id).attachAddon.writeToTerminal('\r\nPassword: '), tabA)
    await expect(first.locator('.tab-terminal-feed.password')).toBeVisible()
    await expect(picker).toBeHidden()
    await first.click()
    await expect(picker).toBeVisible()
    // B also has a pending prompt, but its suggestion setting is off.
    await page.evaluate(id => window.refs.get('term-' + id).attachAddon.writeToTerminal('\r\nPassword: '), tabB)
    await expect(second.locator('.tab-terminal-feed.password')).toBeVisible()
    await second.click()
    await expect(picker).toBeHidden()
    await page.keyboard.press('Control+Tab')
    await expect(picker).toBeVisible()
    await page.locator('.session-current .xterm-helper-textarea').press('Control+c')
    await expect(first.locator('.tab-terminal-feed.password')).toBeHidden()
    await second.click()
    await first.click()
    await expect(picker).toBeHidden()

    // B's password prompt belongs to the live shell even in another window.
    const opened = app.waitForEvent('window')
    expect(await page.evaluate(id => window.store.moveTabToNewWindow(id), tabB)).toBe(true)
    const target = await opened
    const lock = target.locator(`.tabs .tab[data-id="${tabB}"] .tab-terminal-feed.password`)
    await expect(lock).toBeVisible()
    const status = () => target.evaluate(tabId => {
      const { hasPasswordPrompt, isIdle } = window.store.mcpGetTerminalStatus({ tabId })
      return { hasPasswordPrompt, isIdle }
    }, tabB)
    expect(await status()).toEqual({ hasPasswordPrompt: true, isIdle: false })
    await target.locator('.session-current .xterm-helper-textarea').press('Control+c')
    await expect(lock).toBeHidden()
    expect((await status()).hasPasswordPrompt).toBe(false)
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
