const { _electron: electron, expect: playwrightExpect } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const delay = require('./common/wait')
const log = require('./common/log')
const { expect } = require('./common/expect')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const configureMockAI = require('./common/configure-mock-ai')
const { spawn } = require('child_process')
const path = require('path')

describe('AI Create Bookmark', function () {
  let aiServer
  let electronApp

  it.beforeAll(async () => {
    const serverPath = path.join(__dirname, 'common', 'ai-api.js')
    aiServer = spawn('node', [serverPath])
    await new Promise(resolve => setTimeout(resolve, 1000))
  })

  it.afterAll(() => {
    if (aiServer) {
      aiServer.kill()
    }
  })

  it.afterEach(async () => {
    await electronApp?.close()
  })

  it('should configure AI and create bookmark using AI', async function () {
    electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(5500)

    log('open bookmarks page')
    await client.newConnection()
    await delay(2500)

    const sel = '.setting-wrap .ant-tabs-nav-list .ant-tabs-tab-active'
    await client.hasElem(sel)
    const text = await client.getText(sel)
    expect(text).equal('Bookmarks')

    log('enter the bookmark description before setting up AI')
    await client.locator('.create-ai-btn').click()
    const testDescription = 'A test SSH server for development'
    await client.setValue('.ai-bookmark-form textarea', testDescription)
    const generateBtn = client.locator('.ai-bookmark-form button:has-text("Submit")')
    const modal = client.locator('.ai-config-modal')
    await playwrightExpect(modal).toHaveCount(0)
    await generateBtn.click()
    await playwrightExpect(modal.locator('.ai-config-form')).toBeVisible()
    await playwrightExpect(modal.locator('.item-type-aiConfigs')).toBeVisible()
    await client.keyboard.press('Escape')
    await playwrightExpect(modal).toHaveCount(0)
    await playwrightExpect(generateBtn).toBeFocused()
    await playwrightExpect(client.locator('.ai-bookmark-form textarea')).toHaveValue(testDescription)
    await generateBtn.click()
    await playwrightExpect(modal.locator('.ai-config-form')).toBeVisible()

    log('fill AI configuration form')
    await client.setValue('#baseURLAI', 'http://localhost:43434')
    await client.setValue('#apiPathAI', '/chat/completions')
    await client.setValue('#modelAI', 'gpt-3.5-turbo')
    await client.setValue('#apiKeyAI', 'test-api-key')
    await client.setValue('#roleAI', 'You are a helpful assistant')
    await client.setValue('#languageAI', 'English')

    log('save AI configuration')
    await client.click('.ai-config-form button[type="submit"]')
    await playwrightExpect(modal).toHaveCount(0)
    await playwrightExpect(generateBtn).toBeFocused()
    expect(await client.getValue('.ai-bookmark-form textarea')).equal(testDescription)

    log('submit the preserved bookmark description')
    await generateBtn.click()
    await delay(1500)

    log('verify modal and JSON preview')
    await client.hasElem('.custom-modal-wrap')

    const jsonPreview = client.locator('.ai-bookmark-json-preview')
    await client.hasElem('.ai-bookmark-json-preview')
    const previewText = await jsonPreview.textContent()
    expect(previewText).toContain('Test Server')
    expect(previewText).toContain('test.example.com')

    log('toggle to edit mode')
    const editBtn = client.locator('.ai-action-buttons .anticon-edit')
    await editBtn.click()
    await delay(500)

    log('verify editor is shown')
    await client.hasElem('.simple-editor')

    log('edit title and port in editor')
    const timestamp = Date.now()
    const editor = client.locator('.simple-editor textarea')
    const editorContent = await editor.inputValue()
    const updatedContent = editorContent
      .replace('"title": "Test Server"', `"title": "Test Server ${timestamp}"`)
      .replace('"port": 22', '"port": 23')
    await editor.fill(updatedContent)
    await delay(500)

    log('toggle back to preview mode')
    const previewBtn = client.locator('.ai-action-buttons .anticon-eye')
    await previewBtn.click()
    await delay(500)

    log('verify preview shows updated port')
    const updatedPreview = client.locator('.ai-bookmark-json-preview')
    const updatedPreviewText = await updatedPreview.textContent()
    expect(updatedPreviewText).toContain('"port": 23')
    expect(updatedPreviewText).toContain(`"title": "Test Server ${timestamp}"`)

    log('test copy button')
    const copyBtn = client.locator('.ai-action-buttons .anticon-copy')
    await copyBtn.click()
    await delay(500)

    log('verify clipboard content')
    const clipboardContent = await client.readClipboard()
    expect(clipboardContent).toContain('"port": 23')

    log('confirm bookmark creation')
    const confirmBtn = client.locator('.custom-modal-wrap .custom-modal-footer-buttons button:has-text("Confirm")')
    await confirmBtn.click()
    await delay(1000)

    log('verify bookmark was created with updated port')
    const bookmarks = await client.evaluate(() => {
      return window.store.bookmarks
    })
    const createdBookmark = bookmarks.find(b =>
      b.title && b.title.includes(timestamp.toString())
    )
    expect(createdBookmark).toBeDefined()
    expect(createdBookmark.title).toContain(timestamp.toString())
    expect(createdBookmark.host).toEqual('test.example.com')
    expect(createdBookmark.port).toEqual(23)
    expect(createdBookmark.username).toEqual('testuser')
    expect(createdBookmark.type).toEqual('ssh')
    expect(createdBookmark.enableSsh).toEqual(true)
    expect(createdBookmark.enableSftp).toEqual(true)
    expect(createdBookmark.useSshAgent).toEqual(true)
    expect(createdBookmark.x11).toEqual(false)
    expect(createdBookmark.term).toEqual('xterm-256color')
    expect(createdBookmark.displayRaw).toEqual(false)
    expect(createdBookmark.authType).toEqual('password')
    expect(createdBookmark.encode).toEqual('utf8')
    expect(createdBookmark.envLang).toEqual('en_US.UTF-8')

    await delay(500)

    log('verify AI bookmark form is shown')
    await client.hasElem('.ai-bookmark-form')

    log('click cancel button to return to normal form')
    const cancelBtn = client.locator('.ai-bookmark-form .ant-btn .anticon-close').first()
    await cancelBtn.click()
    await delay(1500)

    log('verify returned to normal bookmark edit form')
    await client.hasElem('.form-wrap #ssh-form_host')
  })

  it('keeps the bookmark draft when choosing a saved AI profile on a narrow screen', async () => {
    electronApp = await electron.launch(appOptions)
    const page = await electronApp.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded === true)
    await page.setViewportSize({ width: 480, height: 800 })
    await page.waitForFunction(() => window.store.innerWidth <= 800)
    await page.evaluate(configureMockAI, { id: 'local', nameAI: 'Local provider' })
    await page.evaluate(configureMockAI, { id: 'incomplete', nameAI: 'Incomplete', modelAI: '' })
    await page.evaluate(() => window.store.onNewSshAI())
    const draft = page.locator('.ai-bookmark-form textarea')
    await draft.fill('Development server')
    await page.locator('.ai-bookmark-form button:has-text("Submit")').click()
    const modal = page.locator('.ai-config-modal')
    await playwrightExpect(modal.locator('#nameAI')).toHaveValue('Incomplete')
    await modal.locator('.setting-mobile-back-btn').click()
    await page.evaluate(() => { window.store.isTouchDevice = true })
    const selected = modal.locator('.item-list-unit.active')
    await playwrightExpect(selected.locator('.list-item-remove')).toBeVisible()
    await modal.getByRole('button', { name: 'Local provider', exact: true }).click()
    await modal.getByRole('button', { name: 'Apply', exact: true }).click()
    await playwrightExpect(modal).toHaveCount(0)
    await playwrightExpect(draft).toBeVisible()
    await playwrightExpect(draft).toHaveValue('Development server')
    expect(await page.evaluate(() => window.store.activeAIConfig.id)).equal('local')
  })
})
