const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

const ready = page => page.waitForFunction(
  () => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData,
  null, { timeout: 60000 }
)

test('unseen output and bells follow a background tab across panes until viewed', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await ready(page)
    const id = await page.evaluate(() => {
      const { store } = window
      store.setLayout('c2')
      return store.addTab(undefined, undefined, 1)
    })
    await ready(page)
    const tab = page.locator(`.tab[data-id="${id}"]`)
    const output = tab.locator('.tab-terminal-feed:not(.password)')
    const bell = tab.locator('.tab-bell-icon')
    // Wait for the shell's startup output to settle before hiding the tab.
    await expect(output).toBeVisible({ timeout: 15000 })

    // Write while visible in the second pane, then hide the tab before
    // the temporary icon's debounce runs.
    await page.evaluate(id => {
      const { store } = window
      store.setConfig({ unseenTabOutput: 'untilViewed', terminalBell: 'tabIconAndDesktop' })
      store.clickTab(store.activeTabId0, 0)
      window.refs.get('term-' + id).notifyOnData()
      store.addTab(undefined, undefined, 1)
    }, id)
    await expect(tab).not.toHaveClass(/\bactive\b/)
    await page.evaluate(id => window.refs.get('term-' + id)._notifyOnDataDebounced.flush(), id)
    const activity = () => page.evaluate(id => window.store.mcpListTabs().find(t => t.id === id).onData, id)
    await expect.poll(activity).toBe('feed')
    await expect(output).toHaveCount(0)

    // Mark the first hidden write even if the trailing callback never runs.
    const marked = await page.evaluate(id => {
      const term = window.refs.get('term-' + id)
      term.notifyOnData()
      term.notifyOnData()
      return window.store.unseenTabIds.has(id)
    }, id)
    expect(marked).toBe(true)
    await expect(output).toBeVisible()
    // The MCP activity signal expires independently of the unread icon.
    await expect.poll(activity, { timeout: 10000 }).toBe('')
    await expect(output).toBeVisible()
    await page.evaluate(id => {
      window.notices = []
      window.Notification = class {
        static permission = 'granted'
        constructor (title, { tag }) {
          this.tag = tag
          window.notices.push(this)
        }
      }
      document.hasFocus = () => false
      window.refs.get('term-' + id).attachAddon.writeToTerminal('\x07')
    }, id)
    await expect(bell).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.notices.length)).toBe(1)
    // Include Electron's origin prefix and a five-digit local server port.
    const tag = await page.evaluate(() => window.notices[0].tag)
    expect(tag).toBeTruthy()
    expect(('n#http://127.0.0.1:65535#' + tag).length).toBeLessThanOrEqual(64)

    // Collapsing moves the hidden tab into pane zero and remounts its header.
    await page.evaluate(() => window.store.setLayout('c1'))
    await expect(page.locator('.tabs-inner')).toHaveCount(1)
    await expect(output).toBeVisible()
    await expect(bell).toBeVisible()
    await page.evaluate(id => window.store.notifyTabBell(id), id)
    expect(await page.evaluate(() => window.notices.length)).toBe(1)
    await page.evaluate(() => window.notices[0].onclick())
    await expect(tab).toHaveClass(/\bactive\b/)
    await expect(output).toHaveCount(0)
    await expect(bell).toHaveCount(0)
    // Hiding the tab again must not resurrect the acknowledged marks.
    await page.evaluate(id => {
      const { store } = window
      store.clickTab(store.tabs.find(t => t.id !== id).id, 0)
    }, id)
    await expect(tab).not.toHaveClass(/\bactive\b/)
    await expect(output).toHaveCount(0)
    await expect(bell).toHaveCount(0)
    const retained = await page.evaluate(id => {
      const { store } = window
      const term = window.refs.get('term-' + id)
      term.notifyOnData()
      store.notifyTabBell(id)
      store.delTab(id)
      // A buffered write can flush between removal and React unmount.
      term.notifyOnData()
      term._notifyOnDataDebounced.flush()
      return store.unseenTabIds.has(id) || store.ringingTabIds.has(id) || store.tabActivity.has(id)
    }, id)
    expect(retained).toBe(false)
  } finally {
    await app.close()
  }
})

test('a pending password keeps priority over unread output across a pane collapse', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await ready(page)
    const id = await page.evaluate(() => {
      const { store } = window
      store.setConfig({ unseenTabOutput: 'untilViewed' })
      store.setLayout('c2')
      return store.addTab(undefined, undefined, 1)
    })
    await ready(page)
    await page.evaluate(id => {
      window.store.addTab(undefined, undefined, 1)
      window.refs.get('term-' + id).attachAddon.writeToTerminal('\r\nPassword: ')
    }, id)
    const tab = page.locator(`.tab[data-id="${id}"]`)
    const password = tab.locator('.tab-terminal-feed.password')
    const output = tab.locator('.tab-terminal-feed:not(.password)')
    await expect(password).toBeVisible()
    await page.evaluate(() => window.store.setLayout('c1'))
    await expect(page.locator('.tabs-inner')).toHaveCount(1)
    await expect(password).toBeVisible()
    await expect(output).toHaveCount(0)
    const status = () => page.evaluate(tabId => window.store.mcpGetTerminalStatus({ tabId }), id)
    expect(await status()).toMatchObject({ hasPasswordPrompt: true, isIdle: false })
    await page.evaluate(id => window.refs.get('term-' + id).attachAddon._sendData('\x03'), id)
    await expect(password).toHaveCount(0)
    await expect(output).toBeVisible()
    expect(await status()).toMatchObject({ hasPasswordPrompt: false })
  } finally {
    await app.close()
  }
})

test('desktop bell permission is requested from settings, never from a bell', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await ready(page)
    const labels = await page.evaluate(() => {
      window.requests = 0
      window.Notification = class {
        static permission = 'default'
        static async requestPermission () { window.requests++ }
      }
      window.store.setConfig({ language: 'zh_cn' })
      window.store.openSetting()
      return window.getLang()
    })
    await page.locator('.preferences-nav').getByText(labels.terminal, { exact: true }).click()
    const output = page.locator('[data-setting="unseenTabOutput"]')
    const bell = page.locator('[data-setting="terminalBell"]')
    await expect(output.locator('label')).toHaveText(labels.unseenTabOutput)
    await expect(output).toContainText(labels.unseenTabOutputTemporary)
    await page.locator('#setting-unseenTabOutput').click()
    const options = page.locator('.ant-select-dropdown:visible')
    await expect(options).toContainText(labels.turnOff)
    await options.getByText(labels.unseenTabOutputUntilViewed, { exact: true }).click()
    await expect(bell.locator('label')).toHaveText(labels.terminalBell)
    await expect(bell).toContainText(labels.terminalBellTabIcon)
    await bell.locator('.anticon-question-circle').hover()
    await expect(page.getByRole('tooltip')).toHaveText(labels.terminalBellTip)
    await page.locator('#setting-terminalBell').click()
    await expect(options).toContainText(labels.turnOff)
    await options.getByText(labels.terminalBellTabIconAndDesktop, { exact: true }).click()
    expect(await page.evaluate(() => window.requests)).toBe(1)
    await page.evaluate(() => {
      document.hasFocus = () => false
      window.store.notifyTabBell(window.store.activeTabId)
    })
    expect(await page.evaluate(() => window.requests)).toBe(1)
  } finally {
    await app.close()
  }
})
