const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(1000000)
const delay = require('./common/wait')
const log = require('./common/log')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { expect } = require('./common/expect')

const {
  setupSftpConnection,
  createFile,
  createFolder,
  enterFolder,
  navigateToParentFolder,
  deleteItem,
  closeApp
} = require('./common/common')

describe('file edit operations', function () {
  it('should properly handle file editing, search functionality and copy button', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)
    log('019.file-edit.spec.js: app launched')

    // Set up SFTP connection
    await setupSftpConnection(client)
    log('019.file-edit.spec.js: sftp connection setup')

    // Test local file editing (using context menu)
    await testFileEdit(client, 'local')
    log('019.file-edit.spec.js: local file edit tested')

    // Test remote file editing (testing both context menu and double-click)
    await testFileEdit(client, 'remote', true)
    log('019.file-edit.spec.js: remote file edit tested')

    log('019.file-edit.spec.js: calling close')
    await closeApp(electronApp, __filename)
    log('019.file-edit.spec.js: app closed')
  })
})

async function testFileEdit (client, type, testDoubleClick = false) {
  // Create a parent test folder
  const testFolderName = `edit-test-folder-${Date.now()}`
  await createFolder(client, type, testFolderName)
  await delay(2000)

  // Enter the test folder
  await enterFolder(client, type, testFolderName)
  await delay(2000)

  // Create a test file inside the folder
  const testFileName = `edit-test-file-${Date.now()}.txt`
  await createFile(client, type, testFileName)
  await delay(2000)

  // Test 1: Open editor using context menu
  await client.rightClick(`.session-current .file-list.${type} .sftp-item[title="${testFileName}"]`, 10, 10)
  await delay(1000)

  // Click the "Edit" option from context menu
  await client.click('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item:has-text("Edit")')
  await delay(3000) // Wait for editor modal to open

  // Verify the editor modal is open
  await client.hasElem('.custom-modal-wrap .custom-modal-body textarea')

  // Type multiline test content with repeating keywords for search testing
  const testContent = `This is a ${type} test content for the file editor!
Second line of content with keyword.
Third line has another example.
Fourth line with keyword appearing again.
Fifth line is the last example line.
Keyword appears one final time here.`

  await client.setValue('.custom-modal-wrap .custom-modal-body textarea', testContent)
  await delay(1000)

  // Test 2: Test search functionality
  // Set a search term that appears multiple times - use the correct input selector
  const searchKeyword = 'keyword'
  await client.setValue('.custom-modal-wrap .custom-modal-body .ant-input-search input.ant-input', searchKeyword)
  await delay(500)

  // Press Enter to trigger search
  // await client.keyboard.press('Enter')
  // await delay(1000)

  // Verify that search found some matches (counter should show "1/3" or similar)
  const searchCounterText = await client.getText('.custom-modal-wrap .custom-modal-body .pd1x')
  expect(searchCounterText).not.toBe('0/0')

  // Test next/previous navigation buttons
  // Click "next" button - use a more specific selector
  await client.click('.custom-modal-wrap .custom-modal-body button:has(.anticon-arrow-down)')
  await delay(500)

  // Verify the counter incremented (should now be at "2/3" or similar)
  const nextSearchCounterText = await client.getText('.custom-modal-wrap .custom-modal-body .pd1x')
  expect(nextSearchCounterText).not.toBe(searchCounterText)

  // Click "previous" button - use a more specific selector
  await client.click('.custom-modal-wrap .custom-modal-body button:has(.anticon-arrow-up)')
  await delay(500)

  // Verify counter went back to original value
  const prevSearchCounterText = await client.getText('.custom-modal-wrap .custom-modal-body .pd1x')
  expect(prevSearchCounterText).toBe(searchCounterText)

  // Test 3: Test the copy button
  // Clear the clipboard first
  await client.writeClipboard('')
  await delay(500)

  // Click the copy button - use a more specific selector
  await client.click('.custom-modal-wrap .custom-modal-body button:has(.anticon-copy)')
  await delay(1000)

  // Read clipboard content and verify it matches our test content
  const clipboardContent = await client.readClipboard()
  expect(clipboardContent).toBe(testContent)

  // Click the save button
  await client.click('.custom-modal-wrap .custom-modal-body button:has-text("save")')
  await delay(1000) // Wait for save operation to complete

  // For remote files, also test double-click to open editor
  if (type === 'remote' && testDoubleClick) {
    // Double-click on the file to open editor
    await client.doubleClick(`.session-current .file-list.${type} .sftp-item[title="${testFileName}"]`)
    await delay(3000) // Wait for editor modal to open

    // Verify the editor modal is open
    await client.hasElem('.custom-modal-wrap .custom-modal-body textarea')

    // Get the value from the editor to verify it contains our test content
    const editorValue = await client.getValue('.custom-modal-wrap .custom-modal-body textarea')
    expect(editorValue).toBe(testContent)

    // Test search with a different keyword
    const altSearchKeyword = 'example'
    await client.setValue('.custom-modal-wrap .custom-modal-body .ant-input-search input.ant-input', altSearchKeyword)
    await delay(500)

    // Press Enter to trigger search
    // await client.keyboard.press('Enter')
    // await delay(1000)

    // Verify that search found matches
    const altSearchCounterText = await client.getText('.custom-modal-wrap .custom-modal-body .pd1x')
    expect(altSearchCounterText).not.toBe('0/0')

    // Add more content and save (to verify double-click editing works)
    const additionalContent = '\nAdded through double-click access.'
    await client.setValue('.custom-modal-wrap .custom-modal-body textarea', testContent + additionalContent)
    await delay(1000)

    // Save the updated content
    await client.click('.custom-modal-wrap .custom-modal-body button:has-text("save")')
    await delay(5000)
  }

  // With auto-open enabled, Edit launches the configured command directly.
  // Only stub the program launch, so remote edits still prepare a real copy.
  const row = `.session-current .file-list.${type} .sftp-item[title="${testFileName}"]`
  await client.evaluate(() => {
    window.localStorage.setItem('customEditorCommand', 'test-editor')
    window.localStorage.setItem('customEditorAutoOpen', 'true')
    const run = window.pre.runGlobalAsync
    window.pre.runGlobalAsync = async (name, ...args) => {
      if (name !== 'openFileWithEditor') return run(name, ...args)
      window.editorLaunch = args
    }
    window.restoreEditor = () => {
      window.pre.runGlobalAsync = run
      window.localStorage.removeItem('customEditorCommand')
      window.localStorage.removeItem('customEditorAutoOpen')
      delete window.editorLaunch
      delete window.restoreEditor
    }
  })
  try {
    await client.withContextMenu(row, '.ant-dropdown-menu-item:has-text("Edit"):not(:has-text("Electerm"))')
    await client.waitForFunction(() => window.editorLaunch, null, { timeout: 10000 })
    const [path, command] = await client.evaluate(() => window.editorLaunch)
    expect(command).toBe('test-editor')
    const name = path.split(/[\\/]/).pop()
    if (type === 'remote') {
      expect(name.startsWith('electerm-temp-') && name.endsWith(testFileName)).toBe(true)
    } else {
      expect(name).toBe(testFileName)
    }
    await expect(client.locator('.file-edit-form')).toBeHidden()

    // The built-in editor remains accessible to change the preference.
    await expect(client.locator('.ant-dropdown:not(.ant-dropdown-hidden)')).toHaveCount(0)
    await client.withContextMenu(row, '.ant-dropdown-menu-item:has-text("Electerm")')
    const expected = type === 'remote' && testDoubleClick
      ? testContent + '\nAdded through double-click access.'
      : testContent
    await expect(client.locator('.file-edit-form textarea')).toHaveValue(expected)
  } finally {
    await client.evaluate(() => window.restoreEditor())
  }

  // Close the editor using cancel button
  await client.click('.custom-modal-wrap .custom-modal-body button:has-text("cancel")')
  await delay(2000)

  // Navigate back to the parent folder
  await navigateToParentFolder(client, type)
  await delay(2000)

  // Clean up - delete the test folder
  await deleteItem(client, type, testFolderName)
  await delay(2000)
}
