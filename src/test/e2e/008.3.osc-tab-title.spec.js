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

test('a language switch keeps the osc title on a fresh local tab', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabId = await page.evaluate(() => window.store.activeTabId)
    const titleText = page.locator(`.tab[data-id="${tabId}"] .tab-title-text`)
    const writeOsc = t => page.evaluate(
      ({ id, t }) => window.refs.get('term-' + id).attachAddon.writeToTerminal(`\x1b]0;${t}\x07`),
      { id: tabId, t }
    )
    // Recreate the en_us fresh-tab state: the auto placeholder title + autoTitle.
    const placeholder = await page.evaluate(() => {
      window.store.setConfig({ language: 'en_us' })
      const p = window.translate('newTerminal')
      window.store.updateTab(window.store.activeTabId, { title: p, autoTitle: true })
      return p
    })
    await writeOsc('before')
    await expect(titleText).toContainText('before - ')
    // Switching language changes what e('newTerminal') resolves to, while the
    // stored title stays a snapshot — detection must not depend on it matching.
    const changed = await page.evaluate(p => {
      window.store.setConfig({ language: 'zh_cn' })
      return window.translate('newTerminal') !== p
    }, placeholder)
    expect(changed).toBe(true)
    await writeOsc('after')
    await expect(titleText).toContainText('after - ')
  } finally {
    await app.close()
  }
})

test('duplicating or reloading a tab drops the previous osc title', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabId = await page.evaluate(() => window.store.activeTabId)
    await page.evaluate(
      id => window.refs.get('term-' + id).attachAddon.writeToTerminal('\x1b]0;old program\x07'),
      tabId
    )
    await expect.poll(() => page.evaluate(
      id => window.store.tabs.find(t => t.id === id)?.oscTitle, tabId
    )).toBe('old program')
    // Read the new tab in the same turn it is created, before its terminal
    // mounts and could emit an osc title of its own.
    const dupOsc = await page.evaluate(id => {
      const before = window.store.tabs.map(t => t.id)
      window.store.duplicateTab(id)
      const added = window.store.tabs.find(t => !before.includes(t.id))
      return added ? added.oscTitle : 'NO_NEW_TAB'
    }, tabId)
    expect(dupOsc).toBeUndefined()
    const reloadOsc = await page.evaluate(id => window.store.reloadTab(id)?.oscTitle, tabId)
    expect(reloadOsc).toBeUndefined()
  } finally {
    await app.close()
  }
})

test('tab creation strips forged osc/auto title state from external input', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    // A fresh "+" tab keeps the auto placeholder flag, so osc shows by default.
    const fresh = await page.evaluate(() => {
      const id = window.store.addTab()
      const tab = window.store.tabs.find(t => t.id === id)
      return { autoTitle: tab.autoTitle, oscTitle: tab.oscTitle }
    })
    expect(fresh.autoTitle).toBe(true)
    expect(fresh.oscTitle).toBeUndefined()
    // External input (widget/bookmark/CLI/MCP) must not forge the flag or a stale
    // osc title to bypass the useTerminalControlledTitle gate on a local tab.
    const injected = await page.evaluate(() => {
      const id = window.store.addTab({ title: 'imported', autoTitle: true, oscTitle: 'forged' })
      const tab = window.store.tabs.find(t => t.id === id)
      return { autoTitle: tab.autoTitle, oscTitle: tab.oscTitle }
    })
    expect(injected.autoTitle).toBeUndefined()
    expect(injected.oscTitle).toBeUndefined()
  } finally {
    await app.close()
  }
})
