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
        constructor (title, { tag, body }) {
          this.tag = tag
          this.body = body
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

    // A message takes the place of the bell sent just before it. The bell after
    // it, a second message and a progress report add nothing.
    await page.evaluate(id => {
      window.refs.get('term-' + id).attachAddon.writeToTerminal(
        '\x1b]9;Build finished\x07\x07\x1b]777;notify;Deploy;Waiting\x1b\\\x1b]9;4;1;50\x07'
      )
    }, id)
    await expect.poll(() => page.evaluate(() => window.notices.length)).toBe(2)
    const [first, second] = await page.evaluate(() => window.notices.map(n => ({ tag: n.tag, body: n.body })))
    expect(second).toEqual({ tag: first.tag, body: first.body + '\nBuild finished' })

    // Collapsing moves the hidden tab into pane zero and remounts its header.
    await page.evaluate(() => window.store.setLayout('c1'))
    await expect(page.locator('.tabs-inner')).toHaveCount(1)
    await expect(output).toBeVisible()
    await expect(bell).toBeVisible()
    await page.evaluate(id => window.store.notifyTabBell(id), id)
    expect(await page.evaluate(() => window.notices.length)).toBe(2)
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

test('a terminal message respects hideIP and is ignored when the bell is off', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('app')))
  try {
    const page = await app.firstWindow()
    await ready(page)
    const send = (config, text) => page.evaluate(async ([config, text]) => {
      const { store } = window
      window.notices = []
      window.Notification = class {
        static permission = 'granted'
        constructor (title, { body }) { window.notices.push(body) }
      }
      document.hasFocus = () => false
      store.setConfig(config)
      const { term } = window.refs.get('term-' + store.activeTabId)
      await new Promise(resolve => term.write(text, resolve))
      return window.notices
    }, [config, text])
    const message = '\x1b]9;db1.example.com is down\x07'
    expect(await send({ terminalBell: 'off' }, message)).toEqual([])
    expect(await send({ terminalBell: 'tabIcon' }, message)).toEqual([])
    const blanks = '\x1b]9;\u200c\x07\x1b]777;notify;;\u200d\x07\x1b]777;notify;;\u2800\x07'
    expect(await send({ terminalBell: 'tabIconAndDesktop' }, blanks)).toEqual([])
    const hidden = await send({ terminalBell: 'tabIconAndDesktop', hideIP: true }, message)
    expect(hidden).toHaveLength(1)
    expect(hidden[0]).not.toContain('example')
    // The masked notification counts as a plain bell: a message may follow it.
    const shown = await send({ hideIP: false }, message)
    expect(shown).toEqual([hidden[0] + '\ndb1.example.com is down'])
    // A message with no bell marks its tab once another tab covers it.
    const marks = await page.evaluate(async message => {
      const { store } = window
      const id = store.activeTabId
      const { term } = window.refs.get('term-' + id)
      store.setConfig({ terminalBell: 'tabIcon' })
      const before = store.ringingTabIds.has(id)
      store.addTab()
      await new Promise(resolve => term.write(message, resolve))
      return [before, store.ringingTabIds.has(id)]
    }, message)
    expect(marks).toEqual([false, true])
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
      window.helpUrls = []
      window.pre.openExternal = url => window.helpUrls.push(url)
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
    const guide = 'https://github.com/electerm/electerm/wiki/Terminal-bell-and-notifications'
    const link = page.getByRole('tooltip').locator(`a[href="${guide}"]`)
    async function openHelp (row, touch = false) {
      const icon = row.getByRole('img', { name: 'question-circle' })
      if (touch) {
        await icon.scrollIntoViewIfNeeded()
        await icon.dispatchEvent('touchstart')
        await icon.dispatchEvent('touchend')
      } else {
        await icon.hover()
      }
      await link.click()
      await row.locator('label').hover()
      await expect(link).toBeHidden()
    }
    await openHelp(output)
    await openHelp(bell)
    expect(await page.evaluate(() => window.helpUrls)).toEqual([guide, guide])
    expect(await page.evaluate(() => window.requests)).toBe(0)
    await expect(bell).toContainText(labels.terminalBellTabIcon)
    await page.locator('#setting-terminalBell').click()
    await expect(options).toContainText(labels.turnOff)
    await options.getByText(labels.terminalBellTabIconAndDesktop, { exact: true }).click()
    expect(await page.evaluate(() => window.requests)).toBe(1)
    const englishBell = await page.evaluate(() => {
      window.store.setConfig({ language: 'en_us' })
      return window.getLang().terminalBell
    })
    await expect(bell.locator('label')).toHaveText(englishBell)
    await openHelp(output, true)
    await openHelp(bell, true)
    expect(await page.evaluate(() => window.helpUrls.slice(2))).toEqual([guide, guide])
    await page.evaluate(() => {
      document.hasFocus = () => false
      window.store.notifyTabBell(window.store.activeTabId)
    })
    expect(await page.evaluate(() => window.requests)).toBe(1)
  } finally {
    await app.close()
  }
})
