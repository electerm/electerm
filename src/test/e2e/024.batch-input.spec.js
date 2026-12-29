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

describe('batch input', function () {
  it('pastes once per target using its own paste mode, even with broadcast enabled', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      const waitForTerminal = previous => page.waitForFunction(id => {
        const { store, refs } = window
        return store?.configLoaded && store.activeTabId !== id &&
          refs.get('term-' + store.activeTabId)?.attachAddon?.hasReceivedInitialData
      }, previous)
      await waitForTerminal()
      const first = await page.evaluate(() => window.store.activeTabId)
      await page.evaluate(() => window.store.addTab())
      await waitForTerminal(first)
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
