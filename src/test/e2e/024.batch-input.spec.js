const { _electron: electron } = require('@playwright/test')
const {
  test: it,
  expect
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const delay = require('./common/wait')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { getTerminalContent } = require('./common/basic-terminal-test')

async function openSecondTerminal (page) {
  const waitForTerminal = previous => page.waitForFunction(id => {
    const { store, refs } = window
    return store?.configLoaded && store.activeTabId !== id &&
      refs.get('term-' + store.activeTabId)?.attachAddon?.hasReceivedInitialData
  }, previous)
  await waitForTerminal()
  const first = await page.evaluate(() => window.store.activeTabId)
  await page.evaluate(() => window.store.addTab())
  await waitForTerminal(first)
  return first
}

describe('batch input', function () {
  it('keeps the workflow target in its window during a delayed batch step', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      const id = await openSecondTerminal(page)
      const result = await page.evaluate(async id => {
        const runner = window.refsStatic.get('batch-op-runner')
        // Reuse the open terminal as the result of a previous connect step.
        runner.currentTabId = id
        const writes = []
        const addon = window.refs.get('term-' + id).attachAddon
        const send = addon._sendData
        addon._sendData = data => writes.push(data)
        try {
          const run = runner.executeWorkflow([{ action: 'command', command: 'echo step', prevDelay: 100 }])
          const moved = await window.store.moveTabToNewWindow(id)
          await run
          return { moved, writes, status: runner.status }
        } finally {
          addon._sendData = send
        }
      }, id)
      expect(result).toEqual({ moved: false, writes: ['echo step\r'], status: 'completed' })
      expect(app.windows()).toHaveLength(1)
      expect(await page.evaluate(id => window.store.moveTabToNewWindow(id), id)).toBe(true)
    } finally {
      await app.close()
    }
  })

  it('pastes once per target using its own paste mode, even with broadcast enabled', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      const first = await openSecondTerminal(page)
      await page.locator('.session-current .broadcast-icon').click()
      await expect(page.locator('.session-current .broadcast-icon')).toHaveClass(/active/)
      const result = await page.evaluate(async first => {
        const { refs, store } = window
        const plain = refs.get('term-' + first)
        const active = refs.get('term-' + store.activeTabId)
        // Reinstall the real broadcast wrapper over a recording transport.
        // No test command reaches the host shell.
        const capture = async (target, mode) => {
          await new Promise(resolve => target.term.write(mode + '\r\x1b[2K<router1>', resolve))
          const output = []
          target.socket.send = data => output.push(data)
          target.initSocketEvents()
          target.shouldUseManualHistory = () => true
          return output
        }
        const a = await capture(active, '\x1b[?2004h')
        const b = await capture(plain, '\x1b[?2004l')
        const history = []
        store.addCmdHistory = cmd => history.push(cmd)
        active.batchInput('echo one\necho two')
        active.batchInput('echo single')
        active.batchInput('echo end\n')
        plain.batchInput('echo three\r\necho four')
        plain.batchInput('echo last\n')
        const batch = { active: a.join(''), plain: b.join(''), history: history.slice() }
        // Ordinary input must still broadcast, and a pasted trailing newline
        // must leave a fresh line for detecting a typed exit.
        b.length = 0
        for (const key of 'exit\r') plain.term.input(key)
        active.term.input('x')
        return { batch, typed: b.join(''), exit: plain.isUserTypeExit() }
      }, first)
      expect(result.batch.active).toBe([
        '\x1b[200~echo one\recho two\x1b[201~\r',
        'echo single\r',
        '\x1b[200~echo end\r\x1b[201~\r'
      ].join(''))
      expect(result.batch.plain).toBe('echo three\recho four\recho last\r')
      expect(result.batch.history).toEqual([])
      expect(result.typed).toBe('exit\rx')
      expect(result.exit).toBe(true)
    } finally {
      await app.close()
    }
  })

  it('keeps the draft and both run dialogs open while a selected tab is moving', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await openSecondTerminal(page)
      const setMoving = moving => page.evaluate(value => {
        window.refs.get('term-' + window.store.activeTabId).socket.moving = value
      }, moving)
      const writes = () => page.evaluate(() => window.batchWrites)
      const historyCount = () => page.evaluate(() =>
        window.store.terminalCommandHistory.find(entry => entry.cmd === 'echo history').count)
      const runLabel = await page.evaluate(() => {
        const { store, refs } = window
        store.setCmdHistoryInRightPanel(false)
        store.selectAllBatchInputTabs()
        // Suspend the second destination, and capture writes before the
        // transport can drop them. Nothing reaches the host shell.
        window.batchWrites = []
        for (const id of store.batchInputSelectedTabIds) {
          refs.get('term-' + id).attachAddon._sendData = data => window.batchWrites.push(data)
        }
        store.addCmdHistory('echo history')
        store.addQuickCommand({ id: 'move-test', name: 'Move test', command: 'echo quick' })
        return window.translate('runInAllTerminals')
      })
      await setMoving(true)
      await page.locator('.batch-input-holder').click()
      const draft = page.locator('.bi-full textarea.ant-input')
      await draft.fill('echo draft')
      await draft.press('Enter')
      await expect(page.locator('.message-item.warning').filter({ hasText: 'finish moving' })).toBeVisible()
      await expect(draft).toBeVisible()
      await expect(draft).toHaveValue('echo draft')
      expect(await writes()).toEqual([])
      expect(await page.evaluate(() => window.store.batchInputs)).not.toContain('echo draft')
      await setMoving(false)
      await draft.press('Enter')
      await expect(draft).toBeHidden()
      expect(await writes()).toEqual(['echo draft\r', 'echo draft\r'])
      expect(await page.evaluate(() => window.store.batchInputs)).toContain('echo draft')

      await setMoving(true)
      await page.locator('.cmd-history-trigger').click()
      const row = page.locator('.cmd-history-item').filter({ hasText: 'echo history' })
      await row.hover()
      await row.locator('.cmd-history-item-more').click()
      await page.locator('.cmd-history-menu-item').filter({ hasText: runLabel }).click()
      const run = page.locator('.ant-modal-footer .ant-btn-primary')
      await run.click()
      await expect(run).toBeVisible()
      expect(await historyCount()).toBe(1)
      expect(await writes()).toHaveLength(2)
      await setMoving(false)
      await run.click()
      await expect(run).toBeHidden()
      expect(await historyCount()).toBe(2)
      expect((await writes()).slice(2)).toEqual(['echo history\r', 'echo history\r'])

      await setMoving(true)
      await page.evaluate(() => window.store.openQmRunInTabs('move-test'))
      await run.click()
      expect(await page.evaluate(() => window.store.qmRunInTabsId)).toBe('move-test')
      expect(await writes()).toHaveLength(4)
      await setMoving(false)
      await run.click()
      await expect(run).toBeHidden()
      await expect.poll(writes).toHaveLength(6)
    } finally {
      await app.close()
    }
  })

  it('should execute ls command in selected tabs', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)

    // Wait for app to load
    await delay(3500)

    // Create a new tab first so we have 2 tabs
    await client.click('.tabs .tabs-add-btn')
    await delay(500)
    await client.click('.add-menu-wrap .context-item:has-text("New tab")')
    await client.click('.tabs .tabs-add-btn')
    await delay(1500)

    // Get initial tab count
    const tabsCount = await client.countElem('.tabs .tab')
    expect(tabsCount).toEqual(2)

    const text1 = await getTerminalContent(client)

    // Switch to second tab
    // await client.click('.tabs .tab', 0)
    // await delay(1000)
    const text2 = text1

    // Enter command in batch input
    await client.click('.batch-input-holder')
    await delay(1500)

    // Enter ls command
    await client.setValue('.terminal-footer-flex .bi-full .ant-input', 'ls')
    await delay(1500)

    await client.keyboard.press('Enter')
    await delay(1000)

    // Check first tab output
    await client.click('.tabs .tab', 0)
    await delay(1000)
    const newText1 = await getTerminalContent(client)

    // Check second tab output
    await client.click('.tabs .tab', 1)
    await delay(1000)
    const newText2 = await getTerminalContent(client)

    // Verify command output in both terminals
    expect(newText1.length === text1.length).toEqual(true)
    expect(newText2.length).toBeGreaterThan(text2.length)

    // Check that ls command history is saved
    const batchHistory = await client.evaluate(() => {
      return window.store.batchInputs
    })
    expect(batchHistory).toContain('ls')

    await electronApp.close().catch(console.log)
  })
})
