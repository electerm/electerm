const { _electron: electron, test: it, expect } = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const os = require('os')
const delay = require('./common/wait')
const { basicTerminalTest } = require('./common/basic-terminal-test')
const platform = os.platform()
const isWin = platform.startsWith('win')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
// if (!process.env.LOCAL_TEST && isOs('darwin')) {
//   return
// }

describe('terminal', function () {
  it('selects only the commit ID next to Chinese text and punctuation (#5014)', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
      const pane = await page.evaluateHandle(() => window.refs.get('term-' + window.store.activeTabId))
      await pane.evaluate(({ term, attachAddon }) => new Promise(resolve => {
        // Late startup output from the local shell can overwrite the fixture.
        attachAddon.dispose()
        term.write('\x1b[?1049h\x1b[H!8496：be83f11d583（webauth 密码\r\n提交be83f11d583完成\r\n提交a.b完成', resolve)
      }))
      const point = (col, row) => pane.evaluate((p, { col, row }) => {
        const term = p.getVisibleTerminal()
        const rect = term.element.querySelector('.xterm-screen').getBoundingClientRect()
        return {
          clientX: rect.left + rect.width * col / term.cols,
          clientY: rect.top + rect.height * (row + 0.5) / term.rows
        }
      }, { col, row })
      const selection = () => pane.evaluate(p => p.getVisibleTerminal().getSelection())
      const doubleClick = async (col, row) => {
        const { clientX, clientY } = await point(col, row)
        await page.mouse.dblclick(clientX, clientY)
      }
      await doubleClick(17.75, 0)
      expect(await selection()).toBe('be83f11d583')
      await doubleClick(8.5, 1)
      expect(await selection()).toBe('be83f11d583')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a')

      await page.evaluate(() => window.store.setConfig({ terminalWordSeparator: ' ' }))
      await expect.poll(() => pane.evaluate(p => p.term.options.wordSeparator)).toBe(' ')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a.b')
      await pane.evaluate(p => p.setViewPaused(true))
      await expect.poll(() => pane.evaluate(p => p.pausedTerm?.buffer.active.getLine(2)?.translateToString(true))).toBe('提交a.b完成')
      await pane.evaluate((p, touch) => {
        p.handleTap(touch)
        p.handleTap(touch)
      }, await point(4.5, 2))
      expect(await selection()).toBe('a.b')
      await page.evaluate(() => window.store.setConfig({ terminalWordSeparator: ' .' }))
      await expect.poll(() => pane.evaluate(p => p.pausedTerm.options.wordSeparator)).toBe(' .')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a')
    } finally {
      await app.close()
    }
  })

  it('should open window and local terminal ls/dir command works', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    const cmd = isWin
      ? 'dir'
      : 'ls'
    await delay(13500)
    await basicTerminalTest(client, cmd)
    await electronApp.close().catch(console.log)
  })
})
