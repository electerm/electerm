const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('numbered shortcuts follow the active tab strip and can be rebound or disabled together', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const { first, pinned, otherPane } = await page.evaluate(() => {
      const { store } = window
      const first = store.activeTabId
      store.setLayout('c2', false)
      const otherPane = store.addTab(undefined, undefined, 1)
      const pinned = store.addTab(undefined, undefined, 0)
      store.updateTab(pinned, { isPinned: true })
      return { first, pinned, otherPane }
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
    await tab(otherPane).click()
    await page.keyboard.press('Alt+2')
    expect(await active()).toBe(otherPane)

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
