const { test, expect, _electron: electron } = require('@playwright/test')
const appOptions = require('./common/app-options')

test('osc 0/2 window title shows in front of the tab title', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabId = await page.evaluate(() => window.store.activeTabId)
    const titleText = page.locator(`.tab[data-id="${tabId}"] .tab-title-text`)
    const writeOsc = title => page.evaluate(
      ({ id, t }) => window.refs.get('term-' + id).attachAddon.writeToTerminal(`\x1b]0;${t}\x07`),
      { id: tabId, t: title }
    )

    // A fresh local tab only carries the auto "new terminal" placeholder, so
    // the osc title shows without any setting.
    await writeOsc('working demo')
    await expect(titleText).toContainText('working demo - ')

    // A user-set title hides it again until useTerminalControlledTitle is on.
    // Renaming clears autoTitle, exactly as the tab's handleBlur does.
    await page.evaluate(id => window.store.updateTab(id, { title: 'my box', autoTitle: undefined }), tabId)
    await expect(titleText).toHaveText('my box')
    await page.evaluate(() => window.store.setConfig({ useTerminalControlledTitle: true }))
    await expect(titleText).toHaveText('working demo - my box')

    // Clearing the osc title drops the prefix.
    await writeOsc('')
    await expect(titleText).toHaveText('my box')

    // Remote sessions follow the same setting.
    await writeOsc('remote status')
    await page.evaluate(id => window.store.updateTab(id, {
      type: 'ssh', host: 'example.com', port: 22, username: 'user'
    }), tabId)
    await expect(titleText).toContainText('remote status - my box')
    await page.evaluate(() => window.store.setConfig({ useTerminalControlledTitle: false }))
    await expect(titleText).not.toContainText('remote status')

    // The toggle lives in terminal settings and drives the same behavior.
    await page.evaluate(() => window.store.openSetting())
    const terminalLabel = await page.evaluate(() => window.translate('terminal'))
    await page.locator('.preferences-nav').getByText(terminalLabel, { exact: true }).click()
    const toggle = page.locator('#setting-useTerminalControlledTitle')
    await expect(toggle).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect.poll(() => page.evaluate(() => window.store.config.useTerminalControlledTitle)).toBe(true)
    await expect(titleText).toContainText('remote status - my box')
  } finally {
    await app.close()
  }
})
