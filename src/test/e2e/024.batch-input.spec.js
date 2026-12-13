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
  it('pastes multiline input using the terminal paste mode before submitting', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => {
        const { store, refs } = window
        return store?.configLoaded && refs.get('term-' + store.activeTabId)?.attachAddon?.hasReceivedInitialData
      })
      // Capture the actual xterm output without relying on the host shell's
      // readline configuration or running the commands.
      const writes = await page.evaluate(async () => {
        const terminal = window.refs.get('term-' + window.store.activeTabId)
        const { term, attachAddon } = terminal
        const setMode = enabled => new Promise(resolve =>
          term.write(enabled ? '\x1b[?2004h' : '\x1b[?2004l', resolve))
        const output = []
        const send = attachAddon._sendData
        try {
          attachAddon._sendData = data => output.push(data)
          await setMode(true)
          terminal.batchInput('echo one\necho two')
          terminal.batchInput('echo single')
          terminal.batchInput('echo end\n')
          await setMode(false)
          terminal.batchInput('echo three\r\necho four')
          terminal.batchInput('echo last\n')
          return output.join('')
        } finally {
          attachAddon._sendData = send
        }
      })
      expect(writes).toBe([
        '\x1b[200~echo one\recho two\x1b[201~\r',
        'echo single\r',
        '\x1b[200~echo end\r\x1b[201~\r',
        'echo three\recho four\r',
        'echo last\r'
      ].join(''))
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
