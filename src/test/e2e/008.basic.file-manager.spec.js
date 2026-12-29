const { _electron: electron } = require('@playwright/test')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(200000)
const log = require('./common/log')
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const nanoid = require('./common/uid')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const {
  closeApp,
  createFile,
  createFolder,
  deleteItem,
  enterFolder,
  navigateToParentFolder,
  selectAllContextMenu,
  setupSftpConnection,
  verifyCurrentPath,
  verifyFileExists,
  verifyFileNotExists
} = require('./common/common')

describe('local file manager', function () {
  it('uses Trash by default and keeps items that cannot be trashed', async () => {
    const options = { ...appOptions, env: { ...appOptions.env, LC_ALL: 'en_US.UTF-8' } }
    const dir = join(options.env.HOME, 'delete test')
    const folder = join(dir, 'folder')
    const file = join(dir, 'file.txt')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'child'), 'keep')
    writeFileSync(file, 'keep')
    const app = await electron.launch(options)
    try {
      // Exercise desktop IPC without depending on a desktop trash service in CI.
      await app.evaluate(({ shell }, folder) => {
        shell.trashItem = async path => {
          if (path === folder) throw new Error('Trash unavailable')
          await process.getBuiltinModule('fs/promises').rename(path, path + '.trashed')
        }
      }, folder)
      const page = await app.firstWindow()
      await page.locator('.session-current .split-view-toggle').click()
      const pane = page.locator('.session-current .sftp-local-section')
      const input = pane.locator('.sftp-title input')
      await expect(input).not.toHaveValue('')
      await input.fill(dir)
      await input.press('Enter')
      const row = pane.locator('.real-file-item[title="folder"]')
      await row.click()
      await page.keyboard.press('ControlOrMeta+a')
      await expect(pane.locator('.real-file-item.selected')).toHaveCount(2)
      await page.keyboard.press('Delete')
      const confirm = page.locator('.custom-modal-ok-btn')
      const okText = await page.evaluate(() => window.translate('ok'))
      await expect(confirm).toHaveText(okText)
      await page.locator('.custom-modal-cancel-btn').click()
      expect(existsSync(file)).toBe(true)
      await page.keyboard.press('Delete')
      await confirm.click()
      await expect(pane.locator('.real-file-item[title="file.txt.trashed"]')).toBeVisible()
      await expect(page.getByText('Trash unavailable', { exact: false }).first()).toBeVisible()
      expect(existsSync(join(folder, 'child'))).toBe(true)

      await page.evaluate(() => window.store.openSetting())
      const toggle = page.locator('#setting-moveLocalFilesToTrash')
      await expect(toggle).toHaveAccessibleName('Move deleted local files to Trash')
      await expect(toggle).toBeChecked()
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      await page.evaluate(() => window.store.hideSettingModal())
      await row.click()
      await page.keyboard.press('Delete')
      await expect(confirm).toHaveText(okText)
      await confirm.click()
      await expect(row).toHaveCount(0)
      expect(existsSync(folder)).toBe(false)
    } finally {
      await app.close()
    }
  })

  it('should open window and basic sftp works', async function () {
    const electronApp = await electron.launch(appOptions)
    try {
      const client = await electronApp.firstWindow()
      extendClient(client, electronApp)
      await delay(3500)

      // make a local folder
      await setupSftpConnection(client)
      // Cover permanent deletion on headless hosts without a trash service.
      await client.evaluate(() => window.store.setConfig({ moveLocalFilesToTrash: false }))
      log('009 -> add folder')
      const fname = '00000test-electerm' + nanoid()
      await createFolder(client, 'local', fname)
      expect(await verifyFileExists(client, 'local', fname)).equal(true)

      // enter folder
      await enterFolder(client, 'local', fname)
      expect(await verifyCurrentPath(client, 'local', fname)).equal(true)

      // new file
      log('009 -> add file')
      const fname00 = '00000test-electerm' + nanoid()
      await createFile(client, 'local', fname00)
      expect(await verifyFileExists(client, 'local', fname00)).equal(true)

      // select all and del Control
      log('009 -> select all')
      await selectAllContextMenu(client, 'local')
      await client.keyboard.press('Delete')
      await delay(420)
      await client.keyboard.press('Enter')
      await delay(4000)
      expect(await verifyFileNotExists(client, 'local', fname00)).equal(true)

      // goto parent
      log('009 -> goto parent')
      await navigateToParentFolder(client, 'local')
      expect(await verifyFileExists(client, 'local', fname)).equal(true)

      // del folder
      log('009 -> del folder')
      await deleteItem(client, 'local', fname)
      expect(await verifyFileNotExists(client, 'local', fname)).equal(true)
    } finally {
      await closeApp(electronApp, __filename)
    }
  })
})
