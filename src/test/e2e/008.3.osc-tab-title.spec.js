const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('osc 0/2 window title shows beside the stable tab title', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabId = await page.evaluate(() => window.store.activeTabId)
    const statusText = page.locator(`.tab[data-id="${tabId}"] .tab-osc-title`)
    const writeOsc = title => page.evaluate(
      ({ id, t }) => window.refs.get('term-' + id).attachAddon.writeToTerminal(`\x1b]0;${t}\x07`),
      { id: tabId, t: title }
    )

    const titleText = page.locator('.tab[data-id="' + tabId + '"] .tab-title-text')

    // A fresh local tab only carries the auto "new terminal" placeholder, so
    // the osc title shows without any setting.
    await writeOsc('working demo')
    await expect(statusText).toContainText('working demo')
    // The OSC status leads the session name rather than trailing it.
    const oscLeads = await page.evaluate(id => {
      const tab = document.querySelector(`.tab[data-id="${id}"]`)
      const osc = tab.querySelector('.tab-osc-title').getBoundingClientRect()
      const text = tab.querySelector('.tab-title-text').getBoundingClientRect()
      return osc.left < text.left
    }, tabId)
    expect(oscLeads).toBe(true)

    // A user-set title hides it again until useTerminalControlledTitle is on.
    // Renaming clears autoTitle, exactly as the tab's handleBlur does.
    await page.evaluate(id => window.store.updateTab(id, { title: 'my box', autoTitle: undefined }), tabId)
    await expect(titleText).toHaveText('my box')
    await expect(statusText).toHaveCount(0)
    await page.evaluate(() => window.store.setConfig({ useTerminalControlledTitle: true }))
    await expect(statusText).toContainText('working demo')

    // Clear the OSC title without changing the stable name.
    await writeOsc('')
    await expect(statusText).toHaveCount(0)
    await expect(titleText).toHaveText('my box')

    // Remote sessions follow the same setting.
    await writeOsc('remote status')
    await page.evaluate(id => window.store.updateTab(id, {
      type: 'ssh', host: 'example.com', port: 22, username: 'user'
    }), tabId)
    await expect(statusText).toContainText('remote status')
    await page.evaluate(() => window.store.setConfig({ useTerminalControlledTitle: false }))
    await expect(statusText).toHaveCount(0)

    // The toggle lives in terminal settings and drives the same behavior.
    await page.evaluate(() => window.store.openSetting())
    const terminalLabel = await page.evaluate(() => window.translate('terminal'))
    await page.locator('.preferences-nav').getByText(terminalLabel, { exact: true }).click()
    const toggle = page.locator('#setting-useTerminalControlledTitle')
    await expect(toggle).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect.poll(() => page.evaluate(() => window.store.config.useTerminalControlledTitle)).toBe(true)
    await expect(statusText).toContainText('remote status')
  } finally {
    await app.close()
  }
})

test('a language switch keeps the osc title on a fresh local tab', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const tabId = await page.evaluate(() => window.store.activeTabId)
    const statusText = page.locator(`.tab[data-id="${tabId}"] .tab-osc-title`)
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
    await expect(statusText).toContainText('before')
    // Switching language changes what e('newTerminal') resolves to, while the
    // stored title stays a snapshot — detection must not depend on it matching.
    const changed = await page.evaluate(p => {
      window.store.setConfig({ language: 'zh_cn' })
      return window.translate('newTerminal') !== p
    }, placeholder)
    expect(changed).toBe(true)
    await writeOsc('after')
    await expect(statusText).toContainText('after')
  } finally {
    await app.close()
  }
})

test('duplicating or reloading a tab drops the previous osc title', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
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
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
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

test('long OSC status truncates the whole title and disappears with Hide IP', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const status = 'Running '.repeat(52) + 'full status tail'
    const ids = await page.evaluate(text => {
      const { store } = window
      store.setConfig({ useTerminalControlledTitle: true, hideIP: false })
      const east = store.activeTabId
      const west = store.addTab({ title: 'QA West' })
      store.updateTab(east, { title: 'QA East', autoTitle: undefined, oscTitle: text })
      store.updateTab(west, { oscTitle: text })
      return [east, west]
    }, status)
    const tabs = ids.map(id => page.locator('.tab[data-id="' + id + '"]'))
    for (const [index, tab] of tabs.entries()) {
      const label = tab.locator('.tab-title-text')
      const osc = tab.locator('.tab-osc-title')
      const labels = tab.locator('.tab-title-labels')
      await expect(label).toHaveText(index ? 'QA West' : 'QA East')
      await expect(osc).toContainText(status)
      // The whole title truncates as one unit; the full text stays in the tooltip.
      expect(await labels.evaluate(el => el.clientWidth > 0 && el.clientWidth < el.scrollWidth)).toBe(true)
    }
    await tabs[0].hover()
    await expect(page.getByRole('tooltip')).toContainText('full status tail')
    await page.evaluate(() => window.store.setConfig({ hideIP: true }))
    await expect(tabs[0].locator('.tab-osc-title')).toHaveCount(0)
    await expect(tabs[1].locator('.tab-osc-title')).toHaveCount(0)
    await expect(page.getByRole('tooltip')).not.toContainText('full status tail')
    await expect(tabs[0].locator('.tab-title-text')).toHaveText('QA East')
  } finally {
    await app.close()
  }
})

test('stopping a terminal clears its OSC status and ignores late titles', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const id = await page.evaluate(() => {
      const { store, refs } = window
      store.setConfig({ autoReconnectTerminal: false })
      const id = store.activeTabId
      refs.get('term-' + id).attachAddon.writeToTerminal('\x1b]2;Running\x07')
      return id
    })
    const tab = page.locator('.tab[data-id="' + id + '"]')
    await expect(tab.locator('.tab-osc-title')).toContainText('Running')
    await page.evaluate(id => {
      const pane = window.refs.get('term-' + id)
      pane.onOscTitleChange('Queued')
      pane.socket.close()
    }, id)
    await expect(tab).toHaveClass(/\berror\b/)
    await expect(tab.locator('.tab-osc-title')).toHaveCount(0)
    const titleAfterStop = await page.evaluate(async id => {
      const pane = window.refs.get('term-' + id)
      // xterm may still have buffered output when the socket closes.
      await new Promise(resolve => pane.term.write('\x1b]2;Late status\x07', resolve))
      pane.onOscTitleChange.flush()
      return window.store.tabs.find(tab => tab.id === id).oscTitle
    }, id)
    expect(titleAfterStop).toBeUndefined()
    await expect(tab.locator('.tab-osc-title')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a short OSC program name stays visible ahead of a long SSH session name', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
    const id = await page.evaluate(() => {
      const { store } = window
      store.setConfig({ useTerminalControlledTitle: true, hideIP: false, onlyShowTitleInTab: false })
      const id = store.activeTabId
      store.updateTab(id, {
        type: 'ssh',
        host: '192.168.100.200',
        port: 22,
        username: 'ubuntu',
        title: 'Ubuntu Server',
        autoTitle: undefined,
        oscTitle: 'node'
      })
      return id
    })
    const tab = page.locator('.tab[data-id="' + id + '"]')
    const osc = tab.locator('.tab-osc-title')
    const labels = tab.locator('.tab-title-labels')
    await expect(osc).toHaveText('node')
    // The whole title truncates as one unit, but the leading "node" stays visible.
    expect(await labels.evaluate(el => el.clientWidth < el.scrollWidth)).toBe(true)
    const oscVisible = await page.evaluate(id => {
      const t = document.querySelector(`.tab[data-id="${id}"]`)
      const box = t.querySelector('.tab-title-labels').getBoundingClientRect()
      const oscRect = t.querySelector('.tab-osc-title').getBoundingClientRect()
      const textRect = t.querySelector('.tab-title-text').getBoundingClientRect()
      return oscRect.width > 0 && oscRect.left < textRect.left && oscRect.right <= box.right + 1
    }, id)
    expect(oscVisible).toBe(true)
  } finally {
    await app.close()
  }
})
