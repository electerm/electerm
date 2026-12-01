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
    await client.locator('.setting-tabs-quick-commands #commands_0_command').fill('ls -a')
    await client.click('.setting-tabs-quick-commands button[type="submit"]')
    await client.waitForFunction(id =>
      window.store.quickCommands.find(q => q.id === id)?.commands[0].command === 'ls -a', id)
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

  it('stages multi-step edits to legacy commands in the bookmark form', async () => {
    const app = await electron.launch({
      ...appOptions,
      env: { ...appOptions.env, DATA_PATH: it.info().outputPath('data') }
    })
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await page.evaluate(() => {
        const bookmark = {
          id: 'qm-test-bookmark',
          type: 'local',
          title: 'Command form test',
          quickCommands: [{ name: 'Working directory', command: 'pwd', inputOnly: true }]
        }
        window.store.addItem(bookmark, 'bookmarks')
        window.store.openBookmarkEdit(bookmark)
      })
      const bookmark = page.locator('#local-form')
      await bookmark.getByRole('tab', { name: e('quickCommands') }).click()
      const row = bookmark.getByRole('button', { name: `${e('edit')} Working directory`, exact: true })
      const editor = page.locator('.ant-modal:visible')
      await row.click()
      expect(await editor.locator('#commands_0_command').inputValue()).equal('pwd')
      expect(await editor.locator('#commands_0_enter').isChecked()).equal(false)
      await editor.locator('#commands_0_command').fill('discard this')
      await editor.locator('.ant-modal-close').click()
      await row.click()
      expect(await editor.locator('#commands_0_command').inputValue()).equal('pwd')
      await editor.locator('.qm-step-add').getByRole('button', { name: e('waitForText') }).click()
      await editor.locator('button[type=submit]').click()
      await editor.locator('.ant-form-item-explain-error').waitFor()
      await editor.locator('#commands_1_text').fill('ready')
      await editor.locator('button[type=submit]').click()
      await editor.waitFor({ state: 'hidden' })

      await bookmark.getByRole('button', { name: e('newQuickCommand') }).click()
      await editor.locator('#name').fill('Temporary command')
      await editor.locator('#commands_0_command').fill('ls')
      await editor.locator('button[type=submit]').click()
      await editor.waitFor({ state: 'hidden' })
      await bookmark.getByRole('button', { name: `${e('del')} Temporary command` }).click()

      const readSaved = () => page.evaluate(() =>
        window.store.bookmarks.find(b => b.id === 'qm-test-bookmark').quickCommands
      )
      expect((await readSaved())[0].commands).equal(undefined)
      await bookmark.getByRole('button', { name: e('save'), exact: true }).click()
      await page.waitForFunction(() => window.store.bookmarks
        .find(b => b.id === 'qm-test-bookmark').quickCommands[0].commands?.length === 2)
      const commands = await readSaved()
      expect(commands.length).equal(1)
      const [saved] = commands
      expect(saved.commands[0].command).equal('pwd')
      expect(saved.commands[0].enter).equal(false)
      expect(saved.commands[1].text).equal('ready')
      expect(saved.command).equal(undefined)
      expect(await page.evaluate(() =>
        window.store.quickCommands.some(q => q.name === 'Working directory')
      )).equal(false)
    } finally {
      await app.close()
    }
  })
})
