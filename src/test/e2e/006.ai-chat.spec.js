const { _electron: electron } = require('@playwright/test')
const { test: it, expect } = require('@playwright/test')
const { describe } = it
const delay = require('./common/wait')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { mkdir, mkdtemp, readdir, readFile, rm, writeFile, truncate } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const extendClient = require('./common/client-extend')
const useMockAI = require('./common/ai-api')
const e = require('./common/lang')
const path = require('path')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL1sAAAAASUVORK5CYII='

describe('AI Config and Suggestions', function () {
  const ai = useMockAI(it)
  let electronApp
  let client
  let testRoot
  let dataPath

  async function drafts () {
    return (await readdir(path.join(testRoot, 'tmp'))).filter(name => name.startsWith('electerm-paste-'))
  }

  // Dispatch paste events without changing the system clipboard.
  function paste (input, image, text = 'clipboard text') {
    const clipboardData = new window.DataTransfer()
    if (text) clipboardData.setData('text/plain', text)
    if (image) {
      const bytes = Uint8Array.from(atob(image), c => c.charCodeAt(0))
      clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    }
    const event = new window.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    return event.defaultPrevented
  }

  async function openChat () {
    await ai.configure(client, { apiPathAI: '/images/chat/completions' })
    await client.click('.terminal-footer-ai .ai-icon')
    const chat = client.locator('.ai-chat-container')
    await chat.locator('.new-chat-btn').click()
    const composer = chat.getByRole('textbox', { name: 'Chat message' })
    const send = chat.getByRole('button', { name: 'Send message' })
    return { chat, composer, send }
  }

  it.beforeEach(async () => {
    testRoot = await mkdtemp(path.join(tmpdir(), 'electerm-ai-chat-'))
    const options = isolatedAppOptions(testRoot)
    dataPath = options.env.DATA_PATH
    electronApp = await electron.launch(options)
    client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(4500)
  })

  it.afterEach(async () => {
    try {
      await electronApp?.close()
    } finally {
      electronApp = null
      if (testRoot) await rm(testRoot, { recursive: true, force: true })
    }
  })

  it('pastes clipboard images as temporary attachments and leaves text paste alone', async () => {
    const { chat, composer, send } = await openChat()
    await composer.fill('Explain this')
    expect(await composer.evaluate(paste, null)).toBe(false)
    expect(await composer.evaluate(paste, png)).toBe(true)
    // The input context menu must also offer Paste for an image-only clipboard.
    await client.evaluate(() => { window.pre.readClipboard = () => '' })
    await electronApp.evaluate(({ BrowserWindow }, script) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.paste = () => contents.executeJavaScript(script)
    }, `(${paste})(document.activeElement, ${JSON.stringify(png)}, '')`)
    await composer.click({ button: 'right' })
    const pasteItem = client.getByRole('menuitem', { name: e('paste') })
    await expect(pasteItem).toBeEnabled()
    await pasteItem.click()
    const tags = chat.locator('.ai-chat-attachments .ant-tag')
    await expect(tags).toHaveCount(2)
    await expect(composer).toHaveValue('Explain this')
    await expect(send).toBeEnabled()
    expect(await drafts()).toHaveLength(2)
    await tags.first().locator('.ant-tag-close-icon').click()
    await expect.poll(drafts).toHaveLength(1)
    expect(await readFile(path.join(testRoot, 'tmp', (await drafts())[0]), 'base64')).toBe(png)
    await send.click()
    await expect(chat.locator('.ai-answer-text')).toContainText(png)
    await expect.poll(drafts).toHaveLength(0)
    const saved = await client.evaluate(() => window.store.aiChatHistory.at(-1))
    expect(saved.attachments[0].imageFile).toBeTruthy()
    expect(saved.attachments[0]).not.toHaveProperty('tempImage')
    await expect.poll(() => client.evaluate(async id => {
      const row = await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'findOne', { _id: id })
      return row?.response
    }, saved.id)).toBe(saved.response)
    expect(JSON.parse(saved.response)).toEqual([[
      { type: 'text', text: 'Explain this' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }
    ]])
  })

  it('keeps a pasted draft out of Explain with AI', async () => {
    const { chat, composer, send } = await openChat()
    await composer.fill('Unsent draft')
    await composer.evaluate(paste, png)
    await expect(send).toBeEnabled()
    await client.evaluate(() => { window.store.rightPanelTab = 'info' })
    await expect(chat).toHaveCount(0)
    await client.evaluate(() => window.store.explainWithAi('terminal text'))
    await expect(chat.locator('.ai-answer-text')).toContainText('terminal text')
    const turn = await client.evaluate(() => window.store.aiChatHistory.at(-1))
    expect(JSON.parse(turn.response)).toEqual(['explain terminal output: terminal text'])
    expect(turn.attachments).toEqual([])
    await expect(composer).toHaveValue('Unsent draft')
    await expect(chat.locator('.ai-attachment-name')).toHaveCount(1)
    expect(await drafts()).toHaveLength(1)
  })

  it('keeps the terminal explanation in an empty composer during AI setup', async () => {
    await client.evaluate(() => window.store.explainWithAi('before setup'))
    await expect(client.locator('.ai-config-form')).toBeVisible()
    await expect(client.locator('.ai-chat-textarea')).toHaveValue('explain terminal output: before setup')
  })

  it('keeps the terminal explanation in an empty composer while the Agent is busy', async () => {
    const { chat, composer } = await openChat()
    await chat.locator('.ant-segmented').getByText('Agent', { exact: true }).click()
    await client.evaluate(() => {
      window.store.agentRunning = true
      window.store.explainWithAi('busy')
    })
    await expect(composer).toHaveValue('explain terminal output: busy')
    await expect(chat.locator('.chat-history-item')).toHaveCount(0)
  })

  it('finishes sending a pasted image when the panel closes during the save', async () => {
    const { chat, composer, send } = await openChat()
    await composer.evaluate(paste, png)
    await expect(send).toBeEnabled()
    // Pause the main process at the file read until the composer unmounts.
    await electronApp.evaluate(({ app }) => {
      const fs = process.getBuiltinModule('fs').promises
      const read = fs.readFile
      const resume = new Promise(resolve => { app.resumeRead = resolve })
      fs.readFile = async (filename, ...args) => {
        if (String(filename).includes('electerm-paste-')) {
          fs.readFile = read
          app.readStarted = true
          await resume
        }
        return read(filename, ...args)
      }
    })
    try {
      await send.click()
      await expect.poll(() => electronApp.evaluate(({ app }) => app.readStarted)).toBe(true)
      await client.locator('.right-side-panel-close').click()
      await expect(chat).toHaveCount(0)
    } finally {
      await electronApp.evaluate(({ app }) => app.resumeRead())
    }
    await expect.poll(() => client.evaluate(() => window.store.aiChatHistory.at(-1)?.response || '')).toContain(png)
    await expect.poll(drafts).toHaveLength(0)
  })

  it('waits for an unfinished clipboard image to be removed when quitting', async () => {
    // Keep the write pending until the last window has closed. Only the
    // isolated test app's temporary image goes through this delay.
    await electronApp.evaluate(({ app }) => {
      const fs = process.getBuiltinModule('fs').promises
      const open = fs.open
      const quitting = new Promise(resolve => app.once('will-quit', () => setTimeout(resolve, 100)))
      fs.open = async (filename, ...args) => {
        const handle = await open(filename, ...args)
        if (String(filename).includes('electerm-paste-')) {
          fs.open = open
          const write = handle.writeFile.bind(handle)
          handle.writeFile = async data => {
            await write(data)
            await quitting
          }
        }
        return handle
      }
    })
    await client.evaluate(() => {
      window.pre.runGlobalAsync('stageChatImage', 'image/png', new ArrayBuffer(10)).catch(() => {})
    })
    await expect.poll(drafts).toHaveLength(1)
    await electronApp.close()
    electronApp = null
    expect(await drafts()).toHaveLength(0)
  })

  for (const mode of ['Ask', 'Agent']) {
    it(`retries a rejected ${mode} image message with the selected model`, async () => {
      const apiPathAI = '/images/chat/completions'
      await ai.configure(client, { apiPathAI, modelAI: 'custom-vision' })
      await ai.configure(client, { apiPathAI, id: 'reject-images', nameAI: 'Text only', modelAI: 'text-only' })
      await client.click('.terminal-footer-ai .ai-icon')
      const chat = client.locator('.ai-chat-container')
      await chat.locator('.new-chat-btn').click()
      await chat.locator('.ant-segmented').getByText(mode, { exact: true }).click()
      await chat.locator('input[type=file]').setInputFiles([
        { name: 'terminal.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('exit 1') }
      ])
      const composer = chat.getByRole('textbox', { name: 'Chat message' })
      await composer.fill('Explain this screenshot')
      await chat.getByRole('button', { name: 'Send message' }).click()
      const turn = chat.locator('.chat-history-item').filter({ hasText: 'Explain this screenshot' })
      await expect(turn.getByRole('alert')).toContainText('Image input is unsupported')
      const promptBubble = turn.locator('.ai-prompt-bubble')
      const attachments = turn.getByRole('list', { name: 'Attachments' })
      await expect(promptBubble).toHaveText('Explain this screenshot')
      await expect(attachments.getByRole('listitem')).toHaveText(['terminal.png', 'notes.txt'])
      const bubbleBox = await promptBubble.boundingBox()
      expect((await attachments.boundingBox()).y).toBeGreaterThanOrEqual(bubbleBox.y + bubbleBox.height)
      const persisted = await client.evaluate(async () => {
        const { store } = window
        const entry = store.aiChatHistory.at(-1)
        // Reload only once both the reference and the provider error are durable.
        const read = () => window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'findOne', { _id: entry.id })
        return { id: entry.id, sessionId: entry.chatSessionId, attachment: (await read()).attachments[0] }
      })
      expect(persisted.attachment.imageFile).toBeTruthy()
      expect(persisted.attachment).not.toHaveProperty('dataUrl')
      await expect.poll(() => client.evaluate(async id => {
        const row = await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'findOne', { _id: id })
        return Boolean(row?.requestError)
      }, persisted.id)).toBe(true)
      await client.reload()
      await client.waitForFunction(() => window.store?.activeAIConfig)
      if (!await chat.isVisible()) await client.click('.terminal-footer-ai .ai-icon')
      await expect(turn.getByRole('alert')).toContainText('Image input is unsupported')
      if (mode === 'Agent') {
        await chat.locator('.ant-segmented').getByText('Ask', { exact: true }).click()
        await expect(turn.getByRole('button', { name: 'Switch to Agent to retry' })).toBeDisabled()
        await chat.locator('.ant-segmented').getByText('Agent', { exact: true }).click()
      }
      // A summary taken after this rejection could not have included the answer.
      await client.evaluate(() => {
        const { store } = window
        store.aiChatHistory = [...store.aiChatHistory, {
          id: 'summary-after-rejection',
          chatSessionId: store.currentChatSessionId,
          compressed: true,
          prompt: 'Summary',
          response: 'Previous turns',
          timestamp: Date.now()
        }]
      })
      if (mode === 'Ask') {
        const retry = turn.getByRole('button', { name: 'Retry with selected model' })
        await ai.configure(client, { id: 'pending', nameAI: 'Pending stream', apiPathAI, modelAI: 'pending-stream' })
        await retry.click()
        await turn.getByTitle('Stop this AI request').click()
        await expect(retry).toBeEnabled()
        await expect.poll(() => client.evaluate(async id => {
          const row = await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'findOne', { _id: id })
          return row?.modelAI === 'pending-stream' && !row.isStreaming && !!row.requestError
        }, persisted.id)).toBe(true)
        await client.reload()
        await client.waitForFunction(() => window.store?.activeAIConfig)
        if (!await chat.isVisible()) await client.click('.terminal-footer-ai .ai-icon')
        await expect(retry).toBeEnabled()
        await ai.configure(client, { id: 'empty', nameAI: 'Empty stream', apiPathAI, modelAI: 'empty-stream' })
        await retry.click()
        await expect(turn.getByRole('alert')).toContainText('finished without an answer')
        await expect(chat.locator('.chat-history-item').filter({ hasText: 'Previous turns' })).toBeVisible()
      }
      await composer.fill('A separate draft')
      await chat.locator('.ai-chat-config-select').click()
      await client.locator('.ant-select-item-option').getByText('Mock chat provider', { exact: true }).click()
      await turn.getByRole('button', { name: 'Retry with selected model' }).click()
      await expect(turn.locator('.ai-answer-text')).toContainText('exit 1')
      await expect(composer).toHaveValue('A separate draft')
      const saved = await client.evaluate(() => {
        const { aiChatHistory, currentChatSessionId } = window.store
        return aiChatHistory.filter(h => h.chatSessionId === currentChatSessionId)
      })
      expect(saved).toHaveLength(1)
      expect(saved[0].modelAI).toBe('custom-vision')
      expect(JSON.parse(saved[0].response)).toEqual([[
        { type: 'text', text: 'Explain this screenshot\n\n<file name="notes.txt">\nexit 1\n</file>' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }
      ]])
      await composer.fill('Follow up')
      await chat.getByRole('button', { name: 'Send message' }).click()
      await expect(chat.locator('.chat-history-item').last().locator('.ai-answer-text')).toContainText(png)
      const followUp = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).response))
      expect(followUp.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
      expect(followUp[1].content).toBe(saved[0].response)
      if (mode === 'Ask') {
        await client.evaluate(() => window.store.deleteChatSession(window.store.currentChatSessionId))
      } else {
        // Fill the retention window with newer turns in another chat. The
        // next send prunes the oldest image-bearing turn.
        await client.evaluate(() => {
          const { store } = window
          store.aiChatHistory = [...store.aiChatHistory, ...Array.from({ length: 500 }, (_, i) => ({
            id: 'retention-' + i, chatSessionId: 'other', timestamp: Date.now() + i, prompt: 'text'
          }))]
          store.startNewChat()
        })
        await composer.fill('New turn')
        await chat.getByRole('button', { name: 'Send message' }).click()
      }
      const file = path.join(dataPath, 'ai-chat', persisted.sessionId, persisted.attachment.imageFile)
      await expect.poll(() => require('fs').existsSync(file)).toBe(false)
    })
  }

  it('retries an oversized image context with the current attachment and earlier text', async () => {
    await ai.configure(client, { apiPathAI: '/images/chat/completions' })
    await client.click('.terminal-footer-ai .ai-icon')
    const chat = client.locator('.ai-chat-container')
    await chat.locator('.new-chat-btn').click()
    const sessionId = await client.evaluate(() => window.store.currentChatSessionId)
    const dir = path.join(dataPath, 'ai-chat', sessionId)
    await mkdir(dir, { recursive: true })
    const file = 'a'.repeat(36) + '.image'
    await writeFile(path.join(dir, file), '')
    await truncate(path.join(dir, file), 5 * 1024 * 1024 + 28)
    await client.evaluate(({ sessionId, file }) => {
      const { store } = window
      store.aiChatHistory = Array.from({ length: 4 }, (_, i) => ({
        id: 'older-' + i,
        chatSessionId: sessionId,
        timestamp: Date.now() - 10 + i,
        prompt: 'Earlier message ' + i,
        response: 'Earlier answer',
        attachments: [{ name: 'old.png', size: 5 * 1024 * 1024, imageFile: file, imageType: 'image/png' }]
      }))
    }, { sessionId, file })
    await chat.locator('input[type=file]').setInputFiles({
      name: 'current.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3])
    })
    await chat.getByRole('button', { name: 'Send message' }).click()
    const turn = chat.locator('.chat-history-item').last()
    await expect(turn.getByRole('alert')).toContainText('exceed 20 MiB')
    await expect(turn.locator('.ai-prompt-bubble')).toHaveCount(0)
    await expect(turn.getByRole('list', { name: 'Attachments' })).toHaveText('current.png')
    await turn.getByRole('button', { name: 'Retry without earlier images' }).click()
    await expect(turn.locator('.ai-answer-text')).toContainText('Earlier message 0')
    const reply = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).response))
    expect(reply.slice(0, 4)).toEqual(Array.from({ length: 4 }, (_, i) => 'Earlier message ' + i))
    expect(reply.at(-1)).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }
    ])
  })

  it('should verify AI functionality after configuration', async function () {
    const selectedId = await ai.configure(client)
    await ai.configure(client, {
      id: 'e2e-initial-provider',
      nameAI: 'Initial provider',
      apiPathAI: '/initial/chat/completions'
    })
    // Open AI chat
    await client.click('.terminal-footer-ai .ai-icon')
    await delay(1000)

    // Verify AI chat is open
    await expect(client.locator('.ai-chat-container')).toBeVisible()

    // Get initial chat history count
    const initialHistoryCount = await client.locator('.chat-history-item').count()

    // Enter a test prompt
    const testPrompt = 'Hello, AI assistant! Please provide a long response.'
    await client.fill('.ai-chat-textarea', testPrompt)
    // Switch after typing, with the draft already held by the submit callback.
    const configControls = client.locator('.ai-chat-config-controls')
    const selector = configControls.locator('.ai-chat-config-select')
    await expect(selector).toContainText('Initial provider')
    const inputBox = await client.locator('.ai-chat-textarea').boundingBox()
    const configBox = await selector.boundingBox()
    expect(configBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height - 1)
    await selector.click()
    await client.locator('.ant-select-item-option').getByText('Mock chat provider', { exact: true }).click()
    await expect(selector).toContainText('Mock chat provider')

    // Submit the prompt
    await client.click('.ai-chat-terminals .anticon-send')

    // Wait for response (adjust delay if needed)
    await delay(5000)

    // Get new chat history count
    const newHistoryCount = await client.locator('.chat-history-item').count()

    // Verify chat history increased by 1
    expect(newHistoryCount).toBe(initialHistoryCount + 1)

    // Verify the last chat history item contains the test prompt
    const lastChatItem = await client.locator('.chat-history-item').last()
    const promptContent = await lastChatItem.locator('.ai-prompt-text').textContent()
    expect(promptContent).toContain(testPrompt)

    // The mock answer ends with a GFM table. react-markdown only parses
    // CommonMark unless remark-gfm is enabled, in which case the table arrives
    // as literal `| a | b |` text and never becomes a <table> at all.
    const table = client.locator('.ai-stream-output table').last()
    await expect(table).toBeVisible({ timeout: 15000 })
    const savedTurn = await client.evaluate(() => ({ ...window.store.aiChatHistory.at(-1) }))
    expect(savedTurn.aiConfigId).toBe(selectedId)
    expect(savedTurn).not.toHaveProperty('apiKeyAI')
    expect(savedTurn).not.toHaveProperty('proxyAI')
    expect(await table.locator('thead th').count()).toBe(3)
    expect(await table.locator('tbody tr').count()).toBe(2)
    expect(await table.locator('thead th').first().textContent()).toBe('Name')
    // and it must actually be styled, not just present
    const thBorder = await table.locator('thead th').first().evaluate(
      el => window.getComputedStyle(el).borderTopStyle
    )
    expect(thBorder).toBe('solid')

    // Test new chat functionality (clears the current conversation)
    await client.click('.ai-chat-toolbar .new-chat-btn')
    await delay(1000)

    // Verify that the chat history is now empty
    const finalHistoryCount = await client.locator('.chat-history-item').count()
    expect(finalHistoryCount).toBe(0)

    await configControls.locator('.anticon-question-circle').hover()
    await expect(client.getByRole('link', { name: /AI-model-config-guide/ })).toBeVisible()
    await configControls.locator('.toggle-ai-setting-icon').click()
    await expect(client.getByRole('tab', { name: 'AI Settings', exact: true, selected: true })).toBeVisible()
    await expect(client.getByRole('textbox', { name: 'Enter API provider URL', exact: true })).toHaveValue(savedTurn.baseURLAI)
  })
})
