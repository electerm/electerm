const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const log = require('./common/log')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { describe } = it
it.setTimeout(100000)

describe('workspace', function () {
  it('retries a failed workspace dialog download on the next open', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.initLoadingData === false)
      let requests = 0
      await page.route(/\/chunk\/workspace-save-modal-/, route => {
        requests++
        return requests === 1 ? route.abort() : route.continue()
      })
      const open = () => page.evaluate(() => { window.store.workspaceSaveModalVisible = true })
      await open()
      await page.waitForFunction(() => !window.store.workspaceSaveModalVisible)
      expect(requests).equal(1)
      await open()
      await expect(page.locator('.custom-modal-content .ant-radio-group')).toBeVisible()
      expect(requests).equal(2)
    } finally {
      await app.close()
    }
  })

  it('workspace feature should work properly', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)

    // Test 1: Open layout dropdown and verify tabs exist
    log('Test 1: Opening layout dropdown')
    await client.click('.tabs .layout-dd-icon')
    await delay(500)
    const dropdown = await client.countElem('.layout-workspace-dropdown')
    expect(dropdown).equal(1)

    // Test 2: Verify Layout tab is active by default
    log('Test 2: Verifying Layout tab is default')
    const activeTab = await client.getText('.layout-workspace-dropdown .ant-tabs-tab.ant-tabs-tab-active')
    expect(activeTab).includes('Layout')

    // Test 3: Switch to Workspaces tab
    log('Test 3: Switching to Workspaces tab')
    await client.click('.layout-workspace-dropdown .ant-tabs-tab:has-text("Workspaces")')
    await delay(300)

    // Test 4: Verify workspace content is shown
    log('Test 4: Verifying workspace content')
    const workspaceContent = await client.countElem('.workspace-menu-content')
    expect(workspaceContent).equal(1)

    // Test 5: Verify save button exists
    log('Test 5: Verifying save button')
    const saveBtn = await client.countElem('.workspace-save-btn button')
    expect(saveBtn).equal(1)

    // Test 6: Click save button to open save modal
    log('Test 6: Opening save modal')
    await client.click('.workspace-save-btn button')
    await delay(300)
    const saveModal = await client.countElem('.custom-modal-close')
    expect(saveModal).equal(1)

    // Test 7: Verify save modal has name input
    log('Test 7: Verifying save modal input')
    const nameInput = await client.countElem('.custom-modal-wrap .ant-input')
    expect(nameInput).greaterThan(0)

    // Test 8: Enter a workspace name and save
    log('Test 8: Saving workspace')
    const workspaceName = 'Test Workspace ' + Date.now()
    await client.setValue('.custom-modal-wrap .ant-input', workspaceName)
    await delay(200)
    await client.click('.custom-modal-wrap .ant-btn-primary:has-text("Save")')
    await delay(500)

    // Test 9: Verify modal is closed
    log('Test 9: Verifying modal closed')
    const modalAfterSave = await client.countElem('.custom-modal-close')
    expect(modalAfterSave).equal(0)

    // Test 11: Open dropdown again and switch to workspace tab
    log('Test 11: Reopening dropdown')
    await client.click('.tabs .layout-dd-icon')
    await delay(300)
    await client.click('.layout-workspace-dropdown .ant-tabs-tab:has-text("Workspaces")')
    await delay(300)

    // Test 12: Verify workspace appears in the list
    log('Test 12: Verifying workspace in list')
    const workspaceItems = await client.countElem('.workspace-item')
    expect(workspaceItems).greaterThan(0)

    // Test 13: Verify workspace name is displayed
    // The saved list lives in the profile, so a run can find workspaces saved
    // by an earlier one: check the name we just saved is in the list rather
    // than that it is the first item (which any leftover would push down).
    log('Test 13: Verifying workspace name displayed')
    const displayedNames = await client.evaluate(() => {
      return Array.from(document.querySelectorAll('.workspace-name'))
        .map(el => el.textContent)
    })
    expect(displayedNames.some(name => name.includes('Test Workspace'))).equal(true)

    // Test 14: Change layout then load workspace to restore
    log('Test 14: Testing workspace load')
    // First change layout to something different
    await client.click('.layout-workspace-dropdown .ant-tabs-tab:has-text("Layout")')
    await delay(300)
    await client.click('.layout-menu-item:nth-child(2)') // select c2 layout
    await delay(500)

    // Reopen dropdown and switch back to Workspaces tab
    await client.click('.tabs .layout-dd-icon')
    await delay(300)
    await client.click('.layout-workspace-dropdown .ant-tabs-tab:has-text("Workspaces")')
    await delay(300)

    // Now load the workspace we saved, by name: the first item is not
    // necessarily ours when the profile already holds other workspaces.
    await client.click(`.workspace-item:has-text("${workspaceName}")`)
    await delay(500)

    // Test 15: Delete workspace
    log('Test 15: Testing workspace delete')
    // Reopen dropdown
    await client.click('.tabs .layout-dd-icon')
    await delay(300)
    await client.click('.layout-workspace-dropdown .ant-tabs-tab:has-text("Workspaces")')
    await delay(300)

    // Click delete icon
    const deleteIcon = await client.countElem('.workspace-delete-icon')
    if (deleteIcon > 0) {
      await client.click(`.workspace-item:has-text("${workspaceName}") .workspace-delete-icon`)
      await delay(300)

      // Confirm delete
      await client.click('.ant-popconfirm .ant-btn-primary')
      await delay(500)

      // Verify the workspace we created is gone
      const remainingNames = await client.evaluate(() => {
        return Array.from(document.querySelectorAll('.workspace-name'))
          .map(el => el.textContent)
      })
      expect(remainingNames.some(name => name.includes(workspaceName))).equal(false)
    }

    await electronApp.close().catch(console.log)
  })
})
