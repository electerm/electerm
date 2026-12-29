const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('Ctrl+Tab optionally cycles recent tabs in the focused pane until Ctrl is released', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const { a, b, c, other } = await page.evaluate(() => {
      const { store } = window
      store.setLayout('c2', false)
      const a = store.activeTabId
      const b = store.addTab(undefined, undefined, 0)
      const other = store.addTab(undefined, undefined, 1)
      const c = store.addTab(undefined, undefined, 0)
      return { a, b, c, other }
    })
    const click = id => page.locator(`.tabs .tab[data-id="${id}"]`).click()
    const active = () => page.evaluate(() => window.store.activeTabId)
    await click(a)
    await page.keyboard.press('Control+Tab')
    await expect.poll(active).toBe(b)

    const labels = await page.evaluate(() => {
      window.store.setConfig({ language: 'zh_cn' })
      window.store.openSetting()
      return window.getLang()
    })
    const row = page.locator('[data-setting="tabSwitchingOrder"]')
    await expect(row.locator('label')).toHaveText(labels.tabSwitchingOrder)
    await expect(row).toContainText(labels.sequential)
    await row.locator('.ant-select').click()
    await page.locator('.ant-select-dropdown:visible').getByText(labels.mostRecentlyUsed, { exact: true }).click()
    await expect(row).toContainText(labels.mostRecentlyUsed)
    await page.evaluate(() => window.store.hideSettingModal())

    await click(c)
    await click(other)
    await click(a)
    await page.keyboard.down('Control')
    await page.keyboard.press('Tab')
    expect(await active()).toBe(c)
    await page.keyboard.press('Tab')
    expect(await active()).toBe(b)
    await page.keyboard.press('Shift+Tab')
    expect(await active()).toBe(c)
    await page.keyboard.press('Tab')
    expect(await active()).toBe(b)
    await page.keyboard.up('Control')
    // C was only visited during the cycle. B should toggle back to A.
    await page.keyboard.press('Control+Tab')
    expect(await active()).toBe(a)
    await page.keyboard.press('Control+Tab')
    expect(await active()).toBe(b)
    // A window switch can swallow the modifier release.
    await page.keyboard.down('Control')
    await page.keyboard.press('Tab')
    expect(await active()).toBe(a)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.keyboard.press('Tab')
    await page.keyboard.up('Control')
    expect(await active()).toBe(b)
    expect(await page.evaluate(() => window.store.activeTabId1)).toBe(other)
  } finally {
    await app.close()
  }
})

test('changing switching order cancels pending steps and opening search commits the preview', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const { a, c } = await page.evaluate(() => {
      const { store } = window
      const a = store.activeTabId
      store.addTab()
      const c = store.addTab()
      store.clickTab(a, 0)
      return { a, c }
    })
    await page.waitForFunction(() => window.store.tabs.every(tab => window.refs.get('term-' + tab.id)?.term))
    const active = () => page.evaluate(() => window.store.activeTabId)
    await page.evaluate(() => {
      // Queue both the leading debounce and the trailing throttled shortcut.
      for (let i = 0; i < 2; i++) {
        document.body.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Tab', ctrlKey: true, bubbles: true }))
      }
      window.store.setConfig({ tabSwitchingOrder: 'mru', shortcuts: { terminal_search_shortcutMac: 'ctrl+f' } })
    })
    await page.keyboard.down('Control')
    await page.keyboard.press('Tab')
    expect(await active()).toBe(c)
    // Both the 500 ms throttle and the subsequent 100 ms debounce have elapsed.
    await page.waitForTimeout(700)
    expect(await active()).toBe(c)
    await page.keyboard.press('f')
    await expect(page.locator('.session-current .term-search-wrap input')).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.up('Control')
    expect(await active()).toBe(a)
  } finally {
    await app.close()
  }
})

test('numbered shortcuts move focus from a file filter to another visible terminal', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const second = await page.evaluate(() => {
      window.store.setLayout('c2', false)
      return window.store.addTab(undefined, undefined, 1)
    })
    const terminal = page.locator(`.session-${second} .xterm-helper-textarea`)
    await expect(terminal).toBeFocused()
    await page.keyboard.press('Alt+1')
    await page.locator('.session-current .fileManager.type-tab').click()
    await expect(page.locator('.session-current .sftp-section')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+f')
    await expect(page.locator('.sftp-keyword-bar input')).toBeFocused()
    await page.keyboard.press('Alt+2')
    await expect.poll(() => page.evaluate(() => window.store.activeTabId)).toBe(second)
    await expect(terminal).toBeFocused()
  } finally {
    await app.close()
  }
})

test('numbered shortcuts cross panes in display order and can be rebound or disabled together', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const { first, pinned, third, fourth } = await page.evaluate(() => {
      const { store } = window
      const first = store.activeTabId
      // Leave the middle pane empty and interleave creation across the other two.
      store.setLayout('c3', false)
      const third = store.addTab(undefined, undefined, 2)
      const pinned = store.addTab(undefined, undefined, 0)
      store.updateTab(pinned, { isPinned: true })
      const fourth = store.addTab(undefined, undefined, 2)
      return { first, pinned, third, fourth }
    })
    const tab = id => page.locator(`.tabs .tab[data-id="${id}"]`)
    const active = () => page.evaluate(() => window.store.activeTabId)
    await tab(first).click()
    await page.keyboard.press('Alt+1')
    await expect.poll(active).toBe(pinned)
    // An existing terminal quick command keeps its digit after an upgrade.
    await page.evaluate(id => window.store.updateTab(id, {
      quickCommands: [{ command: 'numbered-tab-test', shortcut: 'alt+2', inputOnly: true }]
    }), pinned)
    await page.waitForFunction(id => window.refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData &&
      window.store.currentQuickCommands.some(c => c.shortcut === 'alt+2'), pinned)
    await page.evaluate(id => window.refs.get('term-' + id).term.focus(), pinned)
    await page.keyboard.press('Alt+2')
    expect(await active()).toBe(pinned)
    await page.evaluate(id => window.store.updateTab(id, { quickCommands: [] }), pinned)
    await page.waitForFunction(() => !window.store.currentQuickCommands.some(c => c.shortcut === 'alt+2'))
    await page.keyboard.press('Alt+2')
    await expect.poll(active).toBe(first)
    await page.keyboard.press('Alt+4')
    await expect.poll(active).toBe(fourth)
    await page.waitForFunction(id => document.activeElement === window.refs.get('term-' + id)?.term?.textarea, fourth)
    await page.keyboard.press('Alt+3')
    await expect.poll(active).toBe(third)
    await page.keyboard.press('Alt+9')
    expect(await active()).toBe(third)
    await page.keyboard.press('Alt+2')
    await expect.poll(active).toBe(first)
    await page.waitForFunction(id => document.activeElement === window.refs.get('term-' + id)?.term?.textarea, first)

    const settings = await page.evaluate(() => {
      window.store.setConfig({ language: 'en_us' })
      window.store.addQuickCommand({ id: 'taken-digit', name: 'Test', command: 'pwd', shortcut: 'ctrl+shift+9' })
      window.store.openSetting()
      return window.translate('settingShortcuts')
    })
    await page.locator('.item-type-setting').getByText(settings, { exact: true }).click()
    const row = page.locator('[data-setting^=app_switchToTab_]')
    await expect(row).toContainText('Tab number (1–9)')
    await row.locator('.ant-select').click()
    await page.locator('.ant-select-item-option').getByText('Ctrl+Shift+1–9', { exact: true }).click()
    const conflict = await page.evaluate(() => window.translate('shortcutAlreadyExists'))
    await expect(page.getByText(conflict, { exact: true })).toBeVisible()
    const choose = async label => {
      await row.locator('.ant-select').click()
      await page.locator('.ant-select-item-option').getByText(label, { exact: true }).click()
      await expect(row).toContainText(label)
    }
    const ctrlAlt = process.platform === 'darwin' ? 'Ctrl+⌥+1–9' : 'Ctrl+Alt+1–9'
    await choose(ctrlAlt)
    await page.evaluate(() => window.store.hideSettingModal())
    await tab(first).click()
    await page.keyboard.press('Alt+1')
    expect(await active()).toBe(first)
    await page.keyboard.press('Control+Alt+1')
    await expect.poll(active).toBe(pinned)

    await page.evaluate(() => window.store.openSetting())
    await page.locator('.item-type-setting').getByText(settings, { exact: true }).click()
    await choose('Not set')
    await page.evaluate(() => window.store.hideSettingModal())
    await tab(first).click()
    await page.keyboard.press('Control+Alt+1')
    await page.keyboard.press('Alt+1')
    expect(await active()).toBe(first)
  } finally {
    await app.close()
  }
})
