/**
 * quick commands test
 * need TEST_HOST TEST_PASS TEST_USER env set
 */

const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const log = require('./common/log')
const appOptions = require('./common/app-options')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const extendClient = require('./common/client-extend')
const e = require('./common/lang')

describe('quick commands', function () {
  it('quick commands form', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    log('open setting')
    await delay(2000)
    await client.click('.btns .anticon-setting')
    await delay(2500)
    log('click quick commands')
    await client.click(`.setting-tabs [role="tab"]:has-text("${e('quickCommands')}")`)
    await client.setValue(
      '.setting-tabs-quick-commands input#name',
      'ls'
    )
    await client.setValue(
      '.setting-tabs-quick-commands textarea.ant-input',
      'ls'
    )
    const qmlist1 = await client.countElem('.setting-tabs-quick-commands .item-list-unit')
    await delay(150)
    await client.click('.setting-tabs-quick-commands button[type="submit"]')
    await delay(2550)
    const qmlist2 = await client.countElem('.setting-tabs-quick-commands .item-list-unit')
    expect(qmlist2).equal(qmlist1 + 1)
    const id = await client.evaluate(() => {
      const { store } = window
      const command = store.quickCommands.findLast(q => q.name === 'ls')
      store.editQuickCommandItem(command.id)
      return command.id
    })
    const settings = client.locator('.setting-tabs-quick-commands')
    const editor = settings.locator('#commands_0_command')
    const script = Array.from({ length: 100 }, (_, i) => 'echo ' + i).join('\n')
    await editor.fill(script)
    await client.waitForFunction(() => {
      const el = document.querySelector('.setting-tabs-quick-commands #commands_0_command')
      const scrollbar = window.getComputedStyle(el, '::-webkit-scrollbar')
      return el.scrollHeight > el.clientHeight && parseFloat(scrollbar.width) > 0
    }, null, { timeout: 5000 })
    const save = settings.locator('.setting-row-left button[type="submit"]')
    await expect(save).toBeInViewport()
    await save.click()
    await client.waitForFunction(({ id, script }) =>
      window.store.quickCommands.find(q => q.id === id)?.commands[0].command === script, { id, script })
    await client.evaluate(() => {
      window.store.updateTab(window.store.activeTabId, {
        quickCommands: [
          {
            name: 'xx',
            command: 'ls'
          }
        ]
      })
    })
    await delay(1150)
    const c1 = await client.evaluate(() => {
      return window.store.quickCommands.length
    })
    const c2 = await client.evaluate(() => {
      return window.store.currentQuickCommands.length
    })
    expect(c2).equal(c1 + 1)
    await electronApp.close().catch(console.log)
  })

  it('filters the terminal panel by a bookmark-only label', async () => {
    // The label filter lives in Chromium storage, separately from DATA_PATH.
    const app = await electron.launch(isolatedAppOptions(it.info().outputPath('profile')))
    try {
      const page = await app.firstWindow()
      // Let the terminal take its initial focus before opening the label dropdown.
      await expect(page.locator('.session-current .xterm-helper-textarea')).toBeFocused({ timeout: 30000 })
      await page.evaluate(() => {
        const { store } = window
        store.setQuickCommandsInRightPanel(false)
        store.updateTab(store.activeTabId, {
          quickCommands: [
            { name: 'Tagged bookmark command', command: 'pwd', labels: ['bookmark-only'] },
            { name: 'Untagged bookmark command', command: 'ls' }
          ]
        })
        store.openQuickCommandBar = true
      })
      const panel = page.locator('.qm-wrap-tooltip')
      await panel.locator('.qm-label-select').click()
      await page.locator('.ant-select-item-option').getByText('bookmark-only', { exact: true }).click()
      await expect(panel.locator('.qm-item')).toHaveText(['Tagged bookmark command'])
    } finally {
      await app.close()
    }
  })

  it('reorders commands with numeric and text IDs by dragging a nested label', async () => {
    const app = await electron.launch(isolatedAppOptions(it.info().outputPath('profile')))
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded && window.store.inActiveTerminal)
      await page.evaluate(() => {
        const { store } = window
        store.setItems('quickCommands', [
          { id: 7, name: 'Numeric' },
          { id: '7', name: 'Text' },
          { id: 'last', name: 'Last' }
        ])
        store.setQuickCommandsInRightPanel(false)
        store.qmSortByFrequency = false
        store.qmGroupByLabel = false
        store.openQuickCommandBar = true
      })
      const items = page.locator('.qm-wrap-tooltip .qm-item')
      await expect(items).toHaveText(['Numeric', 'Text', 'Last'])
      await items.evaluateAll(([first, , last]) => {
        const dataTransfer = new window.DataTransfer()
        const rect = last.getBoundingClientRect()
        for (const [type, item] of [['dragstart', first], ['dragover', last], ['drop', last]]) {
          const label = item.querySelector('span') || item
          label.dispatchEvent(new window.DragEvent(type, {
            bubbles: true, cancelable: true, dataTransfer, clientY: rect.bottom - 1
          }))
        }
      })
      await expect(items).toHaveText(['Text', 'Last', 'Numeric'])
    } finally {
      await app.close()
    }
  })

  it('stages multi-step edits to legacy commands in the bookmark form', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await page.evaluate(() => {
        const bookmark = {
          id: 'qm-test-bookmark',
          type: 'local',
          title: 'Command form test',
          quickCommands: [{ name: 'Space', command: ' ', inputOnly: true }]
        }
        window.store.addItem(bookmark, 'bookmarks')
        window.store.openBookmarkEdit(bookmark)
      })
      const bookmark = page.locator('#local-form')
      await bookmark.getByRole('tab', { name: e('quickCommands') }).click()
      const row = bookmark.getByRole('button', { name: `${e('edit')} Space`, exact: true })
      const editor = page.locator('.ant-modal:visible')
      await row.click()
      expect(await editor.locator('#commands_0_command').inputValue()).equal(' ')
      expect(await editor.locator('#commands_0_enter').isChecked()).equal(false)
      await editor.locator('#commands_0_command').fill('discard this')
      await editor.locator('.ant-modal-close').click()
      await row.click()
      expect(await editor.locator('#commands_0_command').inputValue()).equal(' ')
      await editor.locator('#name').fill('Literal space')
      await editor.locator('button[type=submit]').click()
      await editor.waitFor({ state: 'hidden', timeout: 5000 })
      await bookmark.getByRole('button', { name: `${e('edit')} Literal space`, exact: true }).click()
      await editor.locator('.qm-step-add').getByRole('button', { name: e('waitForText') }).click()
      await editor.locator('button[type=submit]').click()
      await editor.locator('.ant-form-item-explain-error').waitFor()
      await editor.locator('#commands_1_text').fill('   ')
      await editor.locator('button[type=submit]').click()
      await editor.locator('.ant-form-item-explain-error').waitFor()
      await editor.locator('#commands_1_text').fill('ready')
      await editor.locator('button[type=submit]').click()
      await editor.waitFor({ state: 'hidden' })

      await bookmark.getByRole('button', { name: e('newQuickCommand') }).click()
      await editor.locator('#name').fill('Temporary command')
      await editor.locator('button[type=submit]').click()
      await editor.locator('.ant-form-item-explain-error').waitFor()
      await editor.locator('#commands_0_command').fill('ls')
      await editor.locator('button[type=submit]').click()
      await editor.waitFor({ state: 'hidden' })
      await bookmark.getByRole('button', { name: `${e('del')} Temporary command` }).click()

      const readSaved = () => page.evaluate(() =>
        window.store.bookmarks.find(b => b.id === 'qm-test-bookmark').quickCommands
      )
      expect((await readSaved())[0].commands).equal(undefined)
      await bookmark.locator('.bf-actions').getByText(e('save'), { exact: true }).click()
      await page.waitForFunction(() => window.store.bookmarks
        .find(b => b.id === 'qm-test-bookmark').quickCommands[0].commands?.length === 2)
      const commands = await readSaved()
      expect(commands.length).equal(1)
      const [saved] = commands
      expect(saved.name).equal('Literal space')
      expect(saved.commands[0].command).equal(' ')
      expect(saved.commands[0].enter).equal(false)
      expect(saved.commands[1].text).equal('ready')
      expect(saved.command).equal(undefined)
      expect(await page.evaluate(() =>
        window.store.quickCommands.some(q => q.name === 'Literal space')
      )).equal(false)
    } finally {
      await app.close()
    }
  })
})
