const { statSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { _electron: electron } = require('@playwright/test')
const { test: it, expect } = require('@playwright/test')
const { describe } = it
it.setTimeout(200000)
const delay = require('./common/wait')
const nanoid = require('./common/uid')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { setupSftpConnection, closeApp } = require('./common/common')

describe('file info modal', function () {
  it('drops a pending permission dialog when its file row goes away', async () => {
    it.skip(process.platform === 'win32', 'Local permission editing requires POSIX')
    const app = await electron.launch({ ...appOptions, env: { ...appOptions.env, LC_ALL: 'en_US.UTF-8' } })
    try {
      const page = await app.firstWindow()
      extendClient(page, app)
      await page.locator('.session-current .split-view-toggle').click()
      const folder = '.session-current .sftp-local-section .real-file-item[title="Documents"]'
      const edit = '.ant-dropdown-menu-item:has-text("Edit Permission")'
      let chunk
      await page.route(/\/chunk\/file-info-modal-/, route => { chunk = route })
      await page.withContextMenu(folder, edit)
      await expect.poll(() => !!chunk).toBe(true)

      // Navigate before the first import resolves. The original row can no
      // longer apply chmod, so discard its request.
      await page.locator(folder).dblclick()
      await expect(page.locator(folder)).toHaveCount(0)
      const response = page.waitForResponse(chunk.request().url())
      await chunk.continue()
      await (await response).finished()
      await delay(500)
      await expect(page.locator('.file-props')).toHaveCount(0)

      await page.locator('.session-current .sftp-local-section .parent-file-item').dblclick()
      await page.withContextMenu(folder, edit)
      await expect(page.locator('.custom-modal-title')).toHaveText('Edit Folder Permission')
      const dir = join(appOptions.env.HOME, 'Documents')
      const mode = () => statSync(dir).mode & 0o777
      const before = mode()
      const input = page.getByLabel('Octal permissions')
      await expect(input).toHaveValue(before.toString(8).padStart(3, '0'))
      await page.locator('[data-permission="other-read"] input').click()
      await expect(input).toHaveValue((before ^ 4).toString(8).padStart(3, '0'))
      await page.locator('.custom-modal-footer .ant-btn-primary').click()
      await expect.poll(mode).toBe(before ^ 0o004)
      await expect(page.locator('.file-props')).toHaveCount(0)
    } finally {
      await app.close()
    }
  })

  it('keeps octal edits, checkboxes and read-only file properties consistent', async () => {
    it.skip(process.platform === 'win32', 'Local permission editing requires POSIX')
    const name = '01-' + 'report-'.repeat(16) + 'final.csv'
    const file = join(appOptions.env.HOME, name)
    writeFileSync(file, 'fixture', { mode: 0o600 })
    const app = await electron.launch({ ...appOptions, env: { ...appOptions.env, LC_ALL: 'en_US.UTF-8' } })
    try {
      const page = await app.firstWindow()
      extendClient(page, app)
      await page.locator('.session-current .split-view-toggle').click()
      const item = '.session-current .sftp-local-section .real-file-item[title="' + name + '"]'
      await page.withContextMenu(item, '.ant-dropdown-menu-item:has-text("Edit Permission")')
      const input = page.getByLabel('Octal permissions')
      const save = page.locator('.mode-actions .ant-btn-primary')
      await expect(save).toBeDisabled()
      await input.fill('688')
      await expect(save).toBeDisabled()
      await input.fill('631')
      await expect(page.locator('.mode-summary code')).toHaveText('rw--wx--x')
      await expect(page.locator('[data-permission="other-exec"] input')).toBeChecked()
      await input.fill('640')
      await save.click()
      await expect.poll(() => statSync(file).mode & 0o777).toBe(0o640)
      await page.withContextMenu(item, '.anticon-info-circle')
      await expect(page.locator('.mode-summary b')).toHaveText('640')
      await expect(page.locator('.mode-matrix input')).toHaveCount(0)
      await page.setViewportSize({ width: 360, height: 480 })
      await expect(page.locator('.mode-file strong')).toHaveText(/01-.*….*final.csv/)
      const body = page.locator('.mode-dialog .custom-modal-body')
      await expect.poll(() => body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    } finally {
      await app.close()
    }
  })

  it('should open window and basic file info modal works for both local and remote', async function () {
    const electronApp = await electron.launch(appOptions)
    try {
      const client = await electronApp.firstWindow()
      extendClient(client, electronApp)
      await delay(3500)

      // Create SSH connection
      await setupSftpConnection(client)

      // Test local file info modal
      await testFileInfoModal(client, 'local', 'click')
    } finally {
      await closeApp(electronApp, __filename)
    }
  })

  it('should test edit permission functionality for both local and remote files', async function () {
    const electronApp = await electron.launch(appOptions)
    try {
      const client = await electronApp.firstWindow()
      extendClient(client, electronApp)
      await delay(3500)

      // Create SSH connection
      await setupSftpConnection(client)

      // Disposable test folders: headless CI may lack an OS Trash service.
      await client.evaluate(() => window.store.setConfig({ moveLocalFilesToTrash: false }))

      // Test local file edit permission
      await testEditFolderPermission(client, 'local')

      // Test remote file edit permission
      await testEditFolderPermission(client, 'remote')
    } finally {
      await closeApp(electronApp, __filename)
    }
  })
})

async function testEditFolderPermission (client, folderType) {
  const folderName = `${folderType}-test-folder-${nanoid()}`

  // Create a new folder
  await client.withContextMenu(
    `.session-current .file-list.${folderType} .parent-file-item`,
    '.ant-dropdown-menu-item:has-text("New Folder")'
  )
  await delay(200)
  await client.setValue('.session-current .sftp-item input', folderName)
  await client.click('.session-current .sftp-panel-title')
  await delay(2500)

  // Right-click on the folder and select "Edit Permission"
  await client.withContextMenu(
    `.session-current .file-list.${folderType} .sftp-item[title="${folderName}"]`,
    '.ant-dropdown-menu-item:has-text("Edit Permission")'
  )
  await delay(1000)

  // Verify that the edit permission modal is open
  await client.hasElem('.custom-modal-container')

  // Check if the modal title is "Edit Folder Permission"
  const modalTitle = await client.getText('.custom-modal-title')
  expect(modalTitle).toBe('Edit Folder Permission')

  // Change a specific permission (e.g., 'other' 'write')
  const targetGroup = 'other'
  const targetPermission = 'write'
  const cell = client.locator(`[data-permission="${targetGroup}-${targetPermission}"]`)
  const checkbox = cell.locator('input')
  const nowActive = !await checkbox.isChecked()
  await checkbox.click()
  await expect(checkbox).toBeChecked({ checked: nowActive })

  // Save the changes
  await client.click('.custom-modal-footer .ant-btn-primary')
  await delay(2000)

  // Verify that the modal is closed
  await client.hasElem('.custom-modal-container', false)

  // Open folder properties to check if permissions were updated
  await client.withContextMenu(
    `.session-current .file-list.${folderType} .sftp-item[title="${folderName}"]`,
    '.anticon-info-circle'
  )
  await delay(1200)

  // Verify that the specific permission was updated in the folder properties
  await expect(cell).toHaveAttribute('data-enabled', String(nowActive))
  await expect(checkbox).toHaveCount(0)

  // Close the folder properties modal
  await client.click('.custom-modal-close')
  await delay(300)

  // Clean up - delete the test folder
  await client.click(`.session-current .file-list.${folderType} .sftp-item[title="${folderName}"]`)
  await client.keyboard.press('Delete')
  const confirm = client.locator('.custom-modal-ok-btn')
  await expect(confirm).toBeVisible()
  await confirm.click()
  await expect(confirm).toBeHidden()

  // Wait for the confirmed cleanup to finish.
  await expect(client.locator(`.session-current .file-list.${folderType} .sftp-item[title="${folderName}"]`)).toHaveCount(0)
}

async function testFileInfoModal (client, fileType, closeMethod) {
  const fname = `${fileType}-test-electerm-${nanoid()}`

  // Create a new folder
  await client.withContextMenu(
    `.session-current .file-list.${fileType} .real-file-item`,
    '.anticon-folder-add'
  )
  await delay(200)
  await client.setValue('.session-current .sftp-item input', fname)
  await client.click('.session-current .sftp-panel-title')
  await delay(2500)

  // Verify folder was created
  await client.hasElem(`.session-current .file-list.${fileType} .sftp-item[title="${fname}"]`)

  // Open info modal
  await client.withContextMenu(
    `.session-current .file-list.${fileType} .sftp-item[title="${fname}"]`,
    '.anticon-info-circle'
  )
  await delay(1200)

  // Verify modal content and visibility
  await client.hasElem('.custom-modal-container')
  await client.hasElem('.custom-modal-container')
  await client.hasElem('.custom-modal-wrap .file-props')

  // Close modal using different methods
  if (closeMethod === 'click') {
    await client.click('.custom-modal-close')
  } else {
    await client.keyboard.press('Escape')
  }
  await delay(300)

  // Verify modal is closed
  await client.hasElem('.custom-modal-container', false)

  // Delete the test folder
  await client.click(`.session-current .file-list.${fileType} .sftp-item[title="${fname}"]`)
  await delay(400)
  await client.keyboard.press('Delete')
  await delay(400)
  await client.keyboard.press('Enter')
  await delay(2500)

  // Verify folder is deleted
  await client.hasElem(`.session-current .file-list.${fileType} .sftp-item[title="${fname}"]`, false)
}
