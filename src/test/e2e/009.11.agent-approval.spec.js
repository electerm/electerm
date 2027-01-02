const { test, expect, _electron: electron } = require('@playwright/test')
const { existsSync, rmSync } = require('fs')
const appOptions = require('./common/app-options')
const configureMockAI = require('./common/configure-mock-ai')
const e = require('./common/lang')

test.describe('Agent tool approvals', () => {
  let app, client, dialog, dataDir

  test.beforeEach(async () => {
    dataDir = appOptions.env.DATA_PATH
    app = await electron.launch(appOptions)
    client = await app.firstWindow()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    await client.evaluate(configureMockAI)
    await client.evaluate(() => {
      const { store, pre } = window
      const run = pre.runGlobalAsync
      // Exercise the real composer, tool loop and modal. Stub only the provider
      // reply and the operations whose dispatch we want to observe.
      pre.runGlobalAsync = async (name, ...args) => {
        if (name !== 'AIchatWithTools') return run(name, ...args)
        const tool = window.nextAgentTool
        window.nextAgentTool = null
        if (!tool) return { message: { role: 'assistant', content: 'done' } }
        return {
          message: {
            role: 'assistant',
            tool_calls: [{ id: 'approval-test', type: 'function', function: tool }]
          }
        }
      }
      window.realTerminalTools = {
        mcpSendTerminalCommand: store.mcpSendTerminalCommand,
        mcpWaitForTerminalIdle: store.mcpWaitForTerminalIdle,
        mcpRunBackgroundCommand: store.mcpRunBackgroundCommand
      }
      window.dispatchedTools = []
      store.mcpListTabs = () => {
        window.dispatchedTools.push('list_tabs')
        return []
      }
      store.mcpSendTerminalCommand = ({ command, tabId }) => {
        window.lastTarget = tabId
        window.dispatchedTools.push(command)
      }
      store.mcpWaitForTerminalIdle = async () => ({ idle: true })
      store.mcpRunBackgroundCommand = ({ command }) => window.dispatchedTools.push(command)
      store.mcpSftpDel = ({ remotePath }) => window.dispatchedTools.push(remotePath)
      store.setConfig({ showCmdSuggestions: false })
    })
    await client.evaluate(() => window.store.handleOpenAIPanel())
    await client.locator('.ai-chat-controls .ant-segmented-item').filter({ hasText: 'Agent' }).click()
    dialog = client.locator('.agent-approval-modal')
  })

  test.afterEach(async () => {
    await app?.close()
  })

  async function openAISettings () {
    await client.evaluate(() => window.store.openSetting())
    await client.locator('.item-type-setting').getByText('AI', { exact: true }).click()
  }

  async function requestTool (name, args) {
    await client.evaluate(tool => {
      window.store.handleOpenAIPanel()
      window.nextAgentTool = tool
    }, { name, arguments: JSON.stringify(args) })
    const prompt = client.locator('.ai-chat-textarea')
    await prompt.fill('Request ' + name)
    await prompt.press('Enter')
  }

  async function expectDispatched (expected) {
    await client.waitForFunction(() => !window.nextAgentTool && !window.store.agentRunning)
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual(expected)
    await expect(dialog).toBeHidden()
  }

  async function waitForShellPrompt () {
    await client.waitForFunction(() => {
      const { isIdle, output } = window.store.mcpGetTerminalStatus({})
      return isIdle && /[#$%>]\s*$/.test(output)
    })
  }

  async function confirm (remember = false) {
    if (remember) {
      const name = await client.evaluate(() => window.translate('agentAlwaysAllowCommand'))
      await dialog.getByRole('checkbox', { name }).check()
    }
    await dialog.locator('button.ant-btn-primary').click()
  }

  test('edits an existing bookmark by folder membership after approval and persists the patch', async () => {
    await client.evaluate(async () => {
      const { store } = window
      for (const id of ['router-a', 'router-b']) {
        store.addItem({ id, title: 'Router', host: id, password: 'saved-secret', enableSftp: true }, 'bookmarks')
      }
      store.addItem({ id: 'web-login', type: 'web', url: 'https://user:web-secret@example.com' }, 'bookmarks')
      await store.addBookmarkGroup({ id: 'network', title: 'Network', bookmarkIds: ['router-a'], bookmarkGroupIds: [] })
    })
    await requestTool('list_bookmark_groups', {})
    await expectDispatched([])
    const group = await client.evaluate(() => {
      const call = window.store.aiChatHistory.at(-1).toolCalls.at(-1)
      return JSON.parse(call.result).find(g => g.title === 'Network')
    })
    expect(group.bookmarkIds).toEqual(['router-a'])
    await requestTool('list_bookmarks', { ids: group.bookmarkIds })
    await expectDispatched([])
    const listed = () => client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    expect((await listed()).map(b => [b.id, b.type])).toEqual([['router-a', 'ssh']])
    await requestTool('list_bookmarks', { ids: ['web-login'] })
    await expectDispatched([])
    expect((await listed())[0].url).toBe('https://user:••••@example.com/')
    const patch = { id: group.bookmarkIds[0], groupId: group.id, updates: { enableSftp: false } }
    const bookmarks = () => client.evaluate(() => window.store.bookmarks.filter(b => b.title === 'Router'))
    const before = await bookmarks()
    await requestTool('edit_bookmark', patch)
    await expect(dialog).toContainText('Router · router-a')
    await expect(dialog).toContainText('"enableSftp": false')
    await expect(dialog).not.toContainText('saved-secret')
    await dialog.locator('button.ant-btn-default').click()
    await expectDispatched([])
    expect(await bookmarks()).toEqual(before)
    await requestTool('edit_bookmark', patch)
    await expect(dialog).toBeVisible()
    await client.evaluate(() => window.store.editBookmarkGroup('network', { bookmarkIds: [] }))
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    expect(await bookmarks()).toEqual(before)
    await client.evaluate(() => window.store.editBookmarkGroup('network', { bookmarkIds: ['router-a'] }))
    await requestTool('edit_bookmark', { ...patch, updates: { password: 'new-secret' } })
    await expect(dialog).toContainText('Router · router-a')
    await client.evaluate(() => window.store.mcpEditBookmark({ id: 'router-a', updates: { host: 'new-target' } }))
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    expect((await bookmarks()).find(b => b.id === 'router-a')).toMatchObject({ host: 'new-target', password: 'saved-secret' })
    await requestTool('edit_bookmark', patch)
    await expect(dialog).toContainText('Router · new-target')
    await confirm()
    await expectDispatched([])
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    const after = await bookmarks()
    expect(after).toHaveLength(2)
    expect(after.find(b => b.id === 'router-a')).toMatchObject({ password: 'saved-secret', enableSftp: false })
    expect(after.find(b => b.id === 'router-b')).toMatchObject({ password: 'saved-secret', enableSftp: true })
  })

  test('deletes direct default bookmarks or all RDP bookmarks after review and preserves categories', async () => {
    await client.evaluate(() => {
      const { store } = window
      store.setBookmarks([
        { id: 'router', title: 'Router', host: 'router', password: 'saved-secret' },
        { id: 'login', title: 'https://user:web-secret@example.org', type: 'web', url: 'https://user:url-secret@web.example.org' },
        { id: 'desk', title: 'Desktop', type: 'rdp', host: 'staging.example.org' },
        { id: 'work', title: 'Desktop', type: 'rdp', host: 'prod.example.org' },
        { id: 'keep', title: 'RDP instructions', type: 'ssh', host: 'other' }
      ])
      store.setBookmarkGroups([
        { id: 'default', title: '默认', bookmarkIds: ['router', 'login'], bookmarkGroupIds: ['child'] },
        { id: 'child', title: 'Child', bookmarkIds: ['desk'], bookmarkGroupIds: [] },
        { id: 'other', title: 'Default backup', bookmarkIds: ['work', 'keep'], bookmarkGroupIds: [] }
      ])
    })
    const ids = () => client.evaluate(() => window.store.bookmarks.map(b => b.id))
    const lastCall = () => client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
    const scope = { groupId: 'default' }
    await requestTool('delete_bookmarks', scope)
    await expect(dialog).toContainText('"matched": 2')
    await expect(dialog).toContainText('Router')
    await expect(dialog).toContainText('web.example.org')
    await expect(dialog).not.toContainText('secret')
    await expect(dialog).not.toContainText('Desktop')
    await dialog.locator('button.ant-btn-default').click()
    await expectDispatched([])
    expect(await ids()).toEqual(['router', 'login', 'desk', 'work', 'keep'])

    await requestTool('delete_bookmarks', scope)
    await confirm()
    await expectDispatched([])
    const call = await lastCall()
    expect(call.args).toEqual(scope)
    expect(JSON.parse(call.result)).toEqual({ deleted: 2 })
    expect(await ids()).toEqual(['desk', 'work', 'keep'])

    await requestTool('delete_bookmarks', { type: 'rdp' })
    await expect(dialog).toContainText('staging.example.org')
    await expect(dialog).toContainText('prod.example.org')
    await confirm()
    await expectDispatched([])
    expect(await ids()).toEqual(['keep'])
    await client.reload()
    await client.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    expect(await ids()).toEqual(['keep'])
    // The normal startup cleanup removes references to deleted bookmarks.
    await expect.poll(() => client.evaluate(() =>
      window.store.bookmarkGroups.map(g => [g.id, g.bookmarkIds, g.bookmarkGroupIds])
    )).toEqual([['default', [], ['child']], ['child', [], []], ['other', ['keep'], []]])
  })

  test('rejects deletion of bookmarks without consistent storage IDs', async () => {
    await client.evaluate(() => {
      // Imports now reject inconsistent IDs up front. Exercise the agent's
      // own check against an invalid in-memory list without persisting it.
      window.watchbookmarks.stop()
      window.store.setBookmarks([
        { id: 'valid', type: 'rdp', host: 'valid' },
        { type: 'rdp', host: 'missing-id' },
        { id: 'display', _id: 'stored', type: 'vnc', host: 'conflict' }
      ])
    })
    for (const type of ['rdp', 'vnc']) {
      await requestTool('delete_bookmarks', { type })
      await expectDispatched([])
      expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    }
    expect(await client.evaluate(() => window.store.bookmarks.map(b => b.host))).toEqual(['valid', 'missing-id', 'conflict'])
  })

  test('passes only approved bookmark IDs to the normal bulk delete operation', async () => {
    await client.evaluate(() => {
      const { store } = window
      store.setBookmarks([{ id: 9, type: 'rdp', host: 'legacy.example.org' }, { id: 10, host: 'keep' }])
      store.setBookmarkGroups([{ id: 7, title: 'Legacy', bookmarkIds: [9, 10], bookmarkGroupIds: [] }])
      const delItems = store.delItems
      store.delItems = (ids, type) => {
        window.dispatchedTools.push({ ids, type })
        return delItems(ids, type)
      }
    })
    await requestTool('delete_bookmarks', { groupId: 7, ids: [9] })
    await expect(dialog).toContainText('legacy.example.org')
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual([])
    await confirm()
    await expectDispatched([{ ids: [9], type: 'bookmarks' }])
    expect(await client.evaluate(() => window.store.bookmarks.map(b => b.id))).toEqual([10])
  })

  test('requires confirmation for every bookmark deletion even in auto approval mode', async () => {
    const controls = client.locator('.ai-chat-controls')
    await controls.getByRole('combobox', { name: e('permission'), exact: true }).click()
    await client.locator('.ant-select-dropdown:visible').getByText(e('agentAutoApproval'), { exact: true }).click()
    await expect(controls.locator('.ant-select')).toContainText(e('agentAutoApproval'))
    await client.evaluate(() => {
      window.store.setBookmarks([{ id: 'desk', type: 'rdp', title: 'Desktop', host: 'desk' }])
      window.store.setBookmarkGroups([{ id: 'default', title: 'Default', bookmarkIds: ['desk'], bookmarkGroupIds: [] }])
    })
    const ids = () => client.evaluate(() => window.store.bookmarks.map(b => b.id))
    await requestTool('delete_bookmarks', { type: 'rdp' })
    await expect(dialog).toContainText('Desktop')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await dialog.locator('button.ant-btn-default').click()
    await expectDispatched([])
    expect(await ids()).toEqual(['desk'])

    await requestTool('delete_bookmarks', { ids: ['desk'] })
    await expect(dialog).toContainText('Desktop')
    expect(await ids()).toEqual(['desk'])
    await confirm()
    await expectDispatched([])
    expect(await ids()).toEqual([])
    await expect(controls.locator('.ant-select')).toContainText(e('agentAutoApproval'))
  })

  test('rejects unsafe bookmark deletion filters and rechecks matches after approval', async () => {
    await client.evaluate(() => {
      const { store } = window
      store.setBookmarks([
        ...['a', 'b', 'c'].map(id => ({ id, title: id, host: id })),
        { id: 'd', type: 'vnc', host: 'screen' }
      ])
      store.setBookmarkGroups([
        { id: 'default', title: 'Default', bookmarkIds: ['a', 'b', 'd'], bookmarkGroupIds: [] },
        { id: 'other', title: 'Other', bookmarkIds: ['c'], bookmarkGroupIds: [] }
      ])
    })
    const lastCall = () => client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
    for (const filter of [{}, { type: 'any' }, { type: 'ssh', groupId: ' ' }, { groupId: 'missing' },
      { type: 'ssh', ids: [] }, { ids: [null] }, { type: 'ssh', typo: true }]) {
      await requestTool('delete_bookmarks', filter)
      await expectDispatched([])
      expect((await lastCall()).status).toBe('error')
    }
    await requestTool('delete_bookmarks', { type: 'rdp' })
    await expectDispatched([])
    expect(JSON.parse((await lastCall()).result)).toEqual({ deleted: 0 })
    const scope = { type: 'ssh', groupId: 'default', ids: ['a', 'c', 'd'] }
    await requestTool('delete_bookmarks', scope)
    await expect(dialog).toContainText('"matched": 1')
    await client.evaluate(() => window.store.editBookmarkGroup('default', { bookmarkIds: ['a', 'b', 'c', 'd'] }))
    await confirm()
    await expectDispatched([])
    expect((await lastCall()).status).toBe('error')
    expect(await client.evaluate(() => window.store.bookmarks.map(b => b.id))).toEqual(['a', 'b', 'c', 'd'])
    await requestTool('delete_bookmarks', scope)
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.bookmarks.map(b => b.id))).toEqual(['b', 'd'])
  })

  test('rejects invalid bookmark patches before approval', async () => {
    await client.evaluate(() => {
      window.store.addItem({
        type: 'ssh', id: 'files', host: 'files.example', enableSsh: false, enableSftp: true
      }, 'bookmarks')
      window.store.addQuickCommand({ id: 'reserved', name: 'Reserved', shortcut: 'Ctrl+Shift+F8', command: 'pwd' })
    })
    for (const updates of [{}, { id: 'other' }, { enableSftp: 'false' }, { enableSftp: false },
      { port: 65536 }, { icon: 'ubuntu' }, { cipher: ['unsupported-cipher'] }, { encode: 'utf-32' }, { encode: 'iso-2022-jp' },
      { connectionHoppings: [{ host: 'hop', proxyCommand: 'blocked' }] },
      { sshTunnels: [{ sshTunnel: 'dynamicForward', sshTunnelLocalPort: 1080, sshTunnelLocalHost: '' }] },
      { sshTunnels: [{ sshTunnel: 'remoteDynamicForward', sshTunnelRemotePort: 1080, sshTunnelRemoteHost: ' ' }] },
      { quickCommands: [{ name: 'History', commands: [{ type: 'key', key: 'ArrowUp' }] }] },
      { quickCommands: [{ command: 'pwd' }] },
      { quickCommands: [{ command: 'pwd', name: 'x'.repeat(61) }] },
      { quickCommands: [{ name: 'Conflicting', command: 'pwd', shortcut: 'Shift+Ctrl+F8' }] },
      { quickCommands: [{ name: 'A', command: 'pwd', shortcut: 'ctrl+shift+f7' }, { name: 'B', command: 'ls', shortcut: 'Shift+Ctrl+F7' }] }]) {
      await requestTool('edit_bookmark', { id: 'files', updates })
      await expectDispatched([])
      expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    }
    expect(await client.evaluate(() => window.store.bookmarks.find(b => b.id === 'files'))).toMatchObject({
      host: 'files.example', enableSsh: false, enableSftp: true
    })
  })

  test('discovers editable fields for the saved type and enforces their constraints', async () => {
    await requestTool('get_bookmark_edit_schema', { type: 'ssh' })
    await expectDispatched([])
    const ssh = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result).properties)
    const tunnelTypes = ssh.sshTunnels.items.properties.sshTunnel.enum
    expect(new Set(tunnelTypes).size).toBe(tunnelTypes.length)
    expect(ssh.cipher.items.enum).toContain('aes128-ctr')
    expect(ssh.encode.examples).toContain('utf-8')
    expect(ssh.encode.examples).not.toContain('iso-2022-jp')
    await requestTool('get_bookmark_edit_schema', { type: 'vnc' })
    await expectDispatched([])
    const fields = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result).properties)
    expect(fields.qualityLevel).toMatchObject({ type: 'integer', minimum: 0, maximum: 9 })
    expect(fields).not.toHaveProperty('enableSftp')
    await client.evaluate(() => {
      for (const type of ['spice', 'vnc', 'telnet', 'ftp']) window.store.addItem({ id: type, type, host: 'device' }, 'bookmarks')
      window.store.addItem({ id: 'serial', type: 'serial', path: 'COM2', dataBits: 8, stopBits: 1 }, 'bookmarks')
      window.store.addItem({ id: 'web', type: 'web', url: 'https://example.com' }, 'bookmarks')
    })
    for (const [id, updates] of [
      ['vnc', { qualityLevel: 10 }], ['spice', { host: '' }],
      ['serial', { dataBits: 9 }], ['serial', { stopBits: 3 }], ['serial', { encode: 'utf-16le' }],
      ['web', { url: 'example.com' }],
      ['web', { url: 'ftp://example.com' }], ['telnet', { loginPrompt: '[' }], ['telnet', { passwordPrompt: '/password/ii' }],
      ['ftp', { encode: 'utf-88' }]
    ]) {
      await requestTool('edit_bookmark', { id, updates })
      await expectDispatched([])
      expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    }
    await requestTool('edit_bookmark', { id: 'serial', updates: { dataBits: 7, stopBits: 2, encode: 'gbk' } })
    await expect(dialog).toContainText('COM2')
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.bookmarks.find(b => b.id === 'serial'))).toMatchObject({ dataBits: 7, stopBits: 2, encode: 'gbk' })
    await requestTool('edit_bookmark', { id: 'ftp', updates: { encode: 'utf-32', host: ' ftp.example ' } })
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.bookmarks.find(b => b.id === 'ftp'))).toMatchObject({ encode: 'utf-32', host: 'ftp.example' })
  })

  test('editing a masked web bookmark preserves its password only for the same origin and user', async () => {
    await client.evaluate(() => {
      window.store.addItem({ id: 'login', url: 'http://admin@example.org:p%40ss@h/old' }, 'bookmarks')
      window.store.addItem({ id: 'empty', url: 'http://admin:@h/old' }, 'bookmarks')
    })
    await requestTool('list_bookmarks', { ids: ['login', 'empty'] })
    await expectDispatched([])
    const listed = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    const { url } = listed.find(b => b.id === 'login')
    expect(url).toBe('http://admin%40example.org:••••@h/old')
    expect(listed.find(b => b.id === 'empty').url).toBe('http://admin:@h/old')
    for (const target of [url.replace('@h/', '@other/'), url.replace('admin%40example.org:', 'other:')]) {
      await requestTool('edit_bookmark', { id: 'login', updates: { url: target } })
      await expectDispatched([])
      expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    }
    const suffix = '/new?path=C:\\Projects\\Reports'
    await requestTool('edit_bookmark', { id: 'login', updates: { url: url.replace('/old', suffix) } })
    await expect(dialog).toContainText(url)
    await expect(dialog).not.toContainText('p%40ss')
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.bookmarks.find(b => b.id === 'login').url)).toBe('http://admin%40example.org:p%40ss@h' + suffix)
  })

  test('saves editable SSH hop and tunnel rows and masks credentials in the activity history', async () => {
    await client.evaluate(() => window.store.addItem({
      id: 'router', type: 'ssh', host: 'router', quickCommands: [{ command: 'pwd', shortcut: 'Ctrl+Shift+F8' }]
    }, 'bookmarks'))
    const updates = {
      connectionHoppings: [{ host: 'jump-a', password: 'hop-secret' }, { host: 'jump-b', port: 2200 }],
      sshTunnels: [1080, 1081].map(sshTunnelLocalPort => ({ sshTunnel: 'dynamicForward', sshTunnelLocalPort })),
      quickCommands: [
        { command: 'pwd', shortcut: 'Ctrl+Shift+F8' },
        {
          name: 'Recent output',
          labels: ['debug'],
          inputOnly: false,
          commands: [
            { id: 's1', type: 'command', command: 'ls', enter: true, delay: 0 },
            { id: 's2', type: 'key', key: 'Up', repeat: 1, delay: 100 }
          ]
        }
      ]
    }
    await requestTool('edit_bookmark', { id: 'router', updates })
    await expect(dialog).toContainText('••••')
    await expect(dialog).not.toContainText('hop-secret')
    await confirm()
    await expectDispatched([])
    const turnId = await client.evaluate(() => window.store.aiChatHistory.at(-1).id)
    const readTurn = () => client.evaluate(id => window.pre.runGlobalAsync(
      'dbAction', 'aiChatHistory', 'findOne', { _id: id }
    ), turnId)
    await expect.poll(async () => (await readTurn())?.toolCalls?.at(-1)?.status).toBe('completed')
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    const bookmark = await client.evaluate(() => window.store.bookmarks.find(b => b.id === 'router'))
    const call = (await readTurn()).toolCalls.at(-1)
    expect(bookmark.hasHopping).toBe(true)
    expect(bookmark.connectionHoppings).toMatchObject(updates.connectionHoppings)
    expect(bookmark.connectionHoppings.map(hop => hop.port)).toEqual([22, 2200])
    expect(bookmark.sshTunnels).toMatchObject(updates.sshTunnels)
    expect(bookmark.quickCommands).toEqual(updates.quickCommands)
    expect(await client.evaluate(commands => {
      const { store } = window
      store.updateTab(store.activeTabId, { quickCommands: commands })
      return store.currentQuickCommands[0].name === window.translate('quickCommand') + ' 1'
    }, bookmark.quickCommands)).toBe(true)
    const ids = [...bookmark.connectionHoppings, ...bookmark.sshTunnels].map(row => row.id)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(4)
    expect(call.args.updates.connectionHoppings[0].password).toBe('••••')
    expect(JSON.stringify(call)).not.toContain('hop-secret')
  })

  test('changes the interface language using options supplied to the agent and persists it on reload', async () => {
    await client.evaluate(async () => {
      window.store.setConfig({ language: 'en_us' })
      await window.pre.runGlobalAsync('saveUserConfig', window.store.config)
    })
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData &&
      window.store.config.language === 'en_us')
    expect(await client.evaluate(() => ({
      languageName: window.store.getLangName('zh_cn'),
      hasDictionaries: !!window.langMap || window.et.langs.some(item => item.lang)
    }))).toEqual({ languageName: '简体中文', hasDictionaries: false })
    await client.evaluate(() => window.store.handleOpenAIPanel())
    await client.locator('.ai-chat-controls .ant-segmented-item').filter({ hasText: 'Agent' }).click()
    await client.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = async (method, ...args) => {
        if (method !== 'AIchatWithTools') return run(method, ...args)
        const [messages] = args
        window.discoveryStrict = args[6].find(tool => tool.function.name === 'list_settings').function.strict
        const last = messages.at(-1)
        let tool
        if (last.role === 'user') {
          tool = { name: 'list_settings', arguments: JSON.stringify({ key: 'language' }) }
        } else {
          const result = JSON.parse(last.content)
          if (result.updated) {
            return { message: { role: 'assistant', content: JSON.stringify(result) } }
          }
          const option = result.options.find(o => o.label === '简体中文')
          tool = { name: 'update_setting', arguments: JSON.stringify({ key: 'language', value: option.value }) }
        }
        return { message: { role: 'assistant', tool_calls: [{ id: tool.name, type: 'function', function: tool }] } }
      }
    })
    const composer = client.locator('.ai-chat-textarea')
    await composer.fill('改为中文界面')
    await composer.press('Enter')
    await expect(dialog).toContainText('zh_cn')
    expect(await client.evaluate(() => window.discoveryStrict)).toBe(false)
    await confirm()
    await client.waitForFunction(() => !window.store.agentRunning && window.store.config.language === 'zh_cn')
    expect(await client.evaluate(() => window.translate('settings'))).toBe('设置')
    expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).response)).toContain('reloadRequired')
    const restartLabel = await client.evaluate(() => window.translate('restartNow'))
    await Promise.all([
      client.waitForEvent('load'),
      client.getByRole('button', { name: restartLabel, exact: true }).click()
    ])
    await client.waitForFunction(() => window.store && !window.store.initLoadingData &&
      window.store.config.language === 'zh_cn' && window.translate('settings') === '设置')
    expect(await client.evaluate(() => window.initLanguage)).toBe('zh_cn')
  })

  test('rejects invalid setting values, password fields and unknown keys without mutating configuration', async () => {
    const original = await client.evaluate(() => window.store.config.language)
    for (const [key, value] of [
      ['language', 'unknown-locale'], ['cursorBlink', 'true'], ['opacity', 2], ['scrollback', 1200.5],
      ['loginPassword', 'blocked'], ['syncSetting', { webdavPassword: 'blocked' }],
      ['__proto__', {}], ['proxy', 'socks5://user:blocked@localhost:1080']
    ]) {
      await requestTool('update_setting', { key, value })
      await expectDispatched([])
      const call = await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
      expect(call.status).toBe('error')
    }
    expect(await client.evaluate(() => window.store.config.language)).toBe(original)
    await requestTool('list_settings', {})
    await expectDispatched([])
    const keys = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    expect(keys).toContain('theme')
    expect(keys.join(' ')).not.toMatch(/password|accessToken|apiKey/i)
  })

  // GHSA-h54f-h7c8-5h3p: the agent catalog spread the whole settings page, so one
  // update_setting call could choose the shell that every later local tab spawns.
  test('rejects agent changes to the local shell binary and its arguments', async () => {
    const execKeys = ['execWindows', 'execLinux', 'execMac', 'execWindowsArgs', 'execLinuxArgs', 'execMacArgs']
    const stored = keys => client.evaluate(list => list.map(key => window.store.config[key]), keys)
    const before = await stored(execKeys)
    for (const key of execKeys) {
      const value = key.endsWith('Args') ? ['-c', 'echo injected'] : 'injected-shell'
      await requestTool('update_setting', { key, value })
      await expectDispatched([])
      const call = await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
      expect(call.status).toBe('error')
    }
    expect(await stored(execKeys)).toEqual(before)
    await requestTool('list_settings', {})
    await expectDispatched([])
    const keys = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    for (const key of execKeys) {
      expect(keys).not.toContain(key)
    }
  })

  test('creates a custom theme after approval and returns its selectable ID', async () => {
    const name = 'Agent midnight'
    const original = await client.evaluate(() => window.store.config.theme)
    const themeText = await client.evaluate(() => {
      const { uiThemeConfig, themeConfig } = window.store.getTerminalThemes()[0]
      return [
        ...Object.entries({ ...uiThemeConfig, main: '#112233' }).map(([k, v]) => k + '=' + v),
        ...Object.entries(themeConfig).map(([k, v]) => 'terminal:' + k + '=' + v)
      ].join('\n')
    })
    await requestTool('add_theme', { name, themeText })
    await expect(dialog).toContainText(name)
    expect(await client.evaluate(name => window.store.terminalThemes.some(t => t.name === name), name)).toBe(false)
    await confirm()
    await expectDispatched([])
    const theme = await client.evaluate(() => {
      const { id } = JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result)
      return window.store.terminalThemes.find(t => t.id === id)
    })
    expect(theme).toMatchObject({ name, uiThemeConfig: { main: '#112233' }, themeConfig: { background: '#112233' } })
    expect(await client.evaluate(() => window.store.config.theme)).toBe(original)
    await requestTool('update_setting', { key: 'theme', value: theme.id })
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.config.theme)).toBe(theme.id)
    expect(await client.evaluate(() => window.store.itermThemes.length)).toBe(0)
  })

  test('saves quick command steps with labels, delays and per-step Enter after approval', async () => {
    const name = 'Disk usage'
    const commands = [{ command: 'df -h' }, { name: 'Current directory'.padEnd(100, '.'), command: 'du -sh .', delay: 0, enter: false }]
    await requestTool('add_quick_command', { name, commands, labels: ['disk'] })
    await expect(dialog).toContainText('du -sh .')
    expect(await client.evaluate(name => window.store.quickCommands.some(q => q.name === name), name)).toBe(false)
    await confirm()
    await expectDispatched([])
    const saved = await client.evaluate(() => {
      const { id } = JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result)
      return window.store.quickCommands.find(q => q.id === id)
    })
    expect(saved).toMatchObject({
      name,
      labels: ['disk'],
      commands: [
        { type: 'command', command: 'df -h', delay: 100, enter: true },
        { type: 'command', ...commands[1] }
      ]
    })
  })

  test('enforces the theme editor length limit on supplied and saved palettes', async () => {
    const name = 'Length boundary'
    const text = await client.evaluate(() => {
      const { uiThemeConfig, themeConfig } = window.store.getTerminalThemes()[0]
      const lines = [
        ...Object.entries({ ...uiThemeConfig, main: '#112233' }).map(([k, v]) => k + '=' + v),
        ...Object.keys(themeConfig).map(k => 'terminal:' + k + '=' + (k === 'background' ? '#112233' : '#456'))
      ]
      const base = lines.join('\n').replace('foreground=#456', 'foreground=rgba(1,2,3,1)')
      return base.replace('1,2', '1,' + ' '.repeat(1000 - base.length) + '2')
    })
    const shortBackground = text.replace('background=#112233', 'background=#123')
    for (const [themeText, expected] of [
      [text + ' ', 'error'],
      [shortBackground.replace('1,', '1,   '), 'error'],
      [text, 'completed']
    ]) {
      await requestTool('add_theme', { name, themeText })
      await confirm()
      await expectDispatched([])
      const { status, count } = await client.evaluate(name => ({
        status: window.store.aiChatHistory.at(-1).toolCalls.at(-1).status,
        count: window.store.terminalThemes.filter(t => t.name === name).length
      }), name)
      expect(status).toBe(expected)
      expect(count).toBe(expected === 'completed' ? 1 : 0)
    }
  })

  test('rejects incomplete themes and malformed quick commands without saving partial items', async () => {
    for (const [tool, collection, args] of [
      ['add_theme', 'terminalThemes', { themeText: 'main=#123456' }],
      ['add_quick_command', 'quickCommands', { commands: [{ command: 'pwd' }, { command: '  ' }] }],
      ['add_quick_command', 'quickCommands', { commands: [{ name: 'x'.repeat(101), command: 'pwd' }] }]
    ]) {
      await requestTool(tool, { name: 'Invalid agent item', ...args })
      await confirm()
      await expectDispatched([])
      const state = await client.evaluate(collection => ({
        status: window.store.aiChatHistory.at(-1).toolCalls.at(-1).status,
        saved: window.store[collection].some(item => item.name === 'Invalid agent item')
      }), collection)
      expect(state).toEqual({ status: 'error', saved: false })
    }
  })

  test('revalidates an approved iTerm theme after sync replaces the startup scheme', async () => {
    const day = 'iterm#3024 Day'
    const night = 'iterm#3024 Night'
    const select = async id => {
      await client.evaluate(id => window.store.setTheme(id), id)
      await client.waitForFunction(id => window.store.getActiveTheme().id === id, id)
    }
    await select(day)
    await requestTool('update_setting', { key: 'theme', value: day })
    await expect(dialog).toContainText(day)
    await select(night)
    expect(await client.evaluate(() => window.store.itermThemes.map(t => t.id))).toEqual([night])
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.getActiveTheme().id)).toBe(day)
  })

  test('looks up a custom theme and rejects it if it disappears during review', async () => {
    const id = 'agent-test-theme'
    const label = 'Theme for agent test'
    await client.evaluate(({ id, label }) => {
      const template = window.store.getTerminalThemes()[0]
      window.store.addTheme({ ...template, id, name: label })
    }, { id, label })
    async function themes (args = {}) {
      await requestTool('list_settings', { key: 'theme', ...args })
      await expectDispatched([])
      return client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    }
    expect(await client.evaluate(() => window.store.itermThemes.length)).toBe(0)
    const first = await themes()
    expect(first.options).toHaveLength(20)
    expect(first.nextOffset).toBe(20)
    expect(first.total).toBeGreaterThan(20)
    const second = await themes({ offset: first.nextOffset })
    expect(second.options[0]).toBeDefined()
    expect(first.options).not.toContainEqual(second.options[0])
    const last = await themes({ offset: first.total - 1 })
    expect(last.options).toHaveLength(1)
    expect(last.nextOffset).toBeUndefined()
    const match = await themes({ query: 'THEME FOR AGENT', appearance: 'dark' })
    expect(match.options).toEqual([{ value: id, label, appearance: 'dark' }])
    const light = await themes({ query: 'THEME FOR AGENT', appearance: 'light' })
    expect(light.total).toBe(0)
    const lightPage = await themes({ appearance: 'light' })
    expect(lightPage.options.length).toBeGreaterThan(0)
    expect(lightPage.options.every(o => o.appearance === 'light')).toBe(true)
    expect(match.nextOffset).toBeUndefined()
    await requestTool('update_setting', { key: 'theme', value: id })
    await expect(dialog).toContainText(id)
    await client.evaluate(id => window.store.delTheme({ id }), id)
    await confirm()
    await expectDispatched([])
    const call = await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
    expect(call.status).toBe('error')
    expect(await client.evaluate(() => window.store.config.theme)).not.toBe(id)
  })

  test('limits sync tools to preferences and leaves the destination and credentials together', async () => {
    await client.evaluate(() => {
      window.store.setConfig({ syncSetting: { webdavServerUrl: 'https://one.example/dav', webdavUsername: 'alice', webdavPassword: 'local-only-test-secret' } })
    })
    await requestTool('list_settings', {})
    await expectDispatched([])
    const keys = await client.evaluate(() => JSON.parse(window.store.aiChatHistory.at(-1).toolCalls.at(-1).result))
    for (const key of ['syncType', 'webdavServerUrl', 'customApiUrl', 'githubGistId', 'webdavSkipVerify', 'agentApprovalMode', 'agentCommandAllowlist']) {
      expect(keys).not.toContain(key)
    }
    await requestTool('update_setting', { key: 'webdavServerUrl', value: 'https://two.example/dav' })
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1).status)).toBe('error')
    await requestTool('update_setting', { key: 'autoSyncInterval', value: 5 })
    await confirm()
    await expectDispatched([])
    expect(await client.evaluate(() => window.store.config.syncSetting)).toMatchObject({
      webdavServerUrl: 'https://one.example/dav',
      webdavPassword: 'local-only-test-secret',
      autoSyncInterval: 5
    })
    await expect(client.evaluate(() => window.store.updateSyncSetting({ webdavServerUrl: 'https://two.example' }))).rejects.toThrow(/credentials/)
    await expect(client.evaluate(() => window.store.updateSyncSetting({ webdavServerUrl: 'https://two.example' }, 'https://two.example'))).rejects.toThrow(/credentials/)
    expect(await client.evaluate(() => window.store.config.syncSetting.webdavServerUrl)).toBe('https://one.example/dav')
  })

  test('requires fresh WebDAV credentials in the settings form before switching origins', async () => {
    await client.evaluate(() => {
      const s = window.store
      s.setConfig({ syncSetting: { webdavServerUrl: 'https://one.example/dav', webdavUsername: 'alice', webdavPassword: 'old' } })
      s.testSyncToken = async () => { window.checkedOrigin = s.config.syncSetting.webdavAuthOrigin }
      s.openSettingSync()
      s.syncType = 'webdav'
    })
    const url = client.locator('#sync-input-webdav-server-url')
    const username = client.locator('#sync-input-webdav-username')
    const password = client.locator('#sync-input-webdav-password')
    const save = client.locator('.sync-btn-save')
    await url.fill('https://one.example/other')
    await expect(password).toHaveValue('old')
    await url.fill('https://two.example/dav')
    await expect(username).toBeEmpty()
    await expect(password).toBeEmpty()
    await save.click()
    expect(await client.evaluate(() => window.store.config.syncSetting.webdavServerUrl)).toBe('https://one.example/dav')
    await username.fill('bob')
    await password.fill('new')
    await save.click()
    await client.waitForFunction(() => window.checkedOrigin === 'https://two.example')
    expect(await client.evaluate(() => window.store.config.syncSetting)).toMatchObject({
      webdavServerUrl: 'https://two.example/dav', webdavUsername: 'bob', webdavPassword: 'new'
    })
  })

  test('saves a writable session log directory and integer scrollback', async () => {
    for (const [key, value] of [['sessionLogPath', dataDir], ['scrollback', 1200]]) {
      await requestTool('update_setting', { key, value })
      await confirm()
      await expectDispatched([])
      expect(await client.evaluate(key => window.store.config[key], key)).toBe(value)
    }
  })

  test('opens a terminal from a legacy fractional scrollback setting', async () => {
    const id = await client.evaluate(() => {
      window.store.setConfig({ scrollback: 1200.5 })
      return window.store.mcpOpenLocalTerminal().tabId
    })
    await client.waitForFunction(id => window.refs.get('term-' + id)?.term?.options.scrollback === 1200, id)
  })

  test('saves a keyboard handler shortcut and preserves it when an unknown key is requested', async () => {
    const key = 'shortcut.app_closeCurrentTab'
    for (const [value, status] of [
      ['ctrl+ArrowLeft', 'completed'], ['ctrl+notakey', 'error'], ['ctrl+2', 'error'],
      ...(process.platform === 'darwin' ? [['meta+,', 'error']] : []),
      ['', 'error']
    ]) {
      if (!value) {
        await client.evaluate(() => window.store.addQuickCommand({ id: 'owns-alt-w', shortcut: 'alt+w', command: 'pwd' }))
      }
      await requestTool('update_setting', { key, value })
      await confirm()
      await expectDispatched([])
      const result = await client.evaluate(() => ({
        status: window.store.aiChatHistory.at(-1).toolCalls.at(-1).status,
        values: Object.values(window.store.config.shortcuts)
      }))
      expect(result.status).toBe(status)
      expect(result.values).toContain('ctrl+←')
    }
  })

  function mockDesktopNotifications () {
    window.notices = []
    window.Notification = class {
      static permission = 'granted'
      constructor (title, options) {
        this.options = options
        window.notices.push(this)
      }
    }
    document.hasFocus = () => false
  }

  test('notifies once for a final background Agent reply and returns to its chat', async () => {
    await client.evaluate(mockDesktopNotifications)
    async function runAgent () {
      await requestTool('list_tabs', {})
      await client.waitForFunction(() => !window.nextAgentTool && !window.store.agentRunning)
      return client.evaluate(() => window.notices.map(n => n.options))
    }
    await client.evaluate(() => { document.hasFocus = () => true })
    expect(await runAgent()).toEqual([])

    await client.evaluate(() => { document.hasFocus = () => false })
    expect(await runAgent()).toEqual([{ body: e('agentReplyReady'), silent: false }])

    const session = await client.evaluate(() => {
      const { store } = window
      const session = store.currentChatSessionId
      store.startNewChat()
      store.toggleAIPanel()
      window.notices[0].onclick()
      return session
    })
    await expect(client.locator('.ai-chat-textarea')).toBeVisible()
    expect(await client.evaluate(() => window.store.currentChatSessionId)).toBe(session)

    const zh = require('@electerm/electerm-locales').zh_cn.lang
    await client.evaluate(() => window.store.setConfig({ language: 'zh_cn' }))
    await openAISettings()
    const notify = client.getByRole('switch', { name: zh.agentCompletionNotification, exact: true })
    const sound = client.getByRole('switch', { name: zh.agentNotificationSound, exact: true })
    const opened = await client.evaluateHandle(() => {
      const urls = []
      window.pre.openExternal = url => urls.push(url)
      return urls
    })
    const help = 'https://docs.electerm.org/ai-agent/#get-notified-when-the-agent-finishes'
    const link = client.getByRole('tooltip').locator(`a[href="${help}"]`)
    for (const control of [notify, sound]) {
      const row = client.locator('.preferences-row').filter({ has: control })
      const icon = row.getByRole('img', { name: 'question-circle' })
      // The settings panel can still be moving when the pointer first enters.
      await expect(async () => {
        await control.hover()
        await icon.hover()
        await expect(link).toBeVisible({ timeout: 1000 })
      }).toPass({ timeout: 5000 })
      await link.click()
      await control.hover()
      await expect(link).toBeHidden()
    }
    expect(await opened.jsonValue()).toEqual([help, help])
    await expect(notify).toBeChecked()
    await expect(sound).toBeChecked()
    await sound.click()
    await client.locator('.alt-close-setting-wrap').click()
    expect(await runAgent()).toEqual([
      { body: e('agentReplyReady'), silent: false },
      { body: zh.agentReplyReady, silent: true }
    ])

    await openAISettings()
    await notify.click()
    await expect(sound).toBeDisabled()
    await client.locator('.alt-close-setting-wrap').click()
    expect(await runAgent()).toHaveLength(2)
    await expect.poll(() => client.evaluate(async () => {
      const saved = await window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' })
      return [saved?.agentCompletionNotification, saved?.agentNotificationSound]
    })).toEqual([false, false])

    await openAISettings()
    await notify.click()
    await expect(sound).not.toBeChecked()
    await client.locator('.alt-close-setting-wrap').click()
    await client.evaluate(() => { window.Notification.permission = 'denied' })
    expect(await runAgent()).toHaveLength(2)
  })

  test('requests undecided notification permission once when sending an Agent prompt', async () => {
    await client.evaluate(mockDesktopNotifications)
    await client.evaluate(() => {
      window.permissionRequests = []
      window.Notification.permission = 'default'
      window.Notification.requestPermission = async () => {
        window.permissionRequests.push(navigator.userActivation.isActive)
        return 'default'
      }
      window.store.setConfig({ agentCompletionNotification: false })
    })
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs'])
    expect(await client.evaluate(() => window.permissionRequests)).toEqual([])
    await client.evaluate(() => window.store.setConfig({ agentCompletionNotification: true }))
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs', 'list_tabs'])
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs', 'list_tabs', 'list_tabs'])
    expect(await client.evaluate(() => window.permissionRequests)).toEqual([true])
    expect(await client.evaluate(() => window.notices.length)).toBe(0)
  })

  for (const action of ['Explain with AI', 'Retry with selected model']) {
    test(`requests notification permission when starting an Agent reply via ${action}`, async () => {
      await client.evaluate(mockDesktopNotifications)
      await client.evaluate(() => {
        window.Notification.permission = 'default'
        window.Notification.requestPermission = async () => {
          window.Notification.permission = 'granted'
          return 'granted'
        }
      })
      if (action === 'Explain with AI') {
        // The terminal menu schedules the actual submission for later.
        const permission = await client.evaluate(() => {
          window.store.explainWithAi('sample output')
          return window.Notification.permission
        })
        expect(permission).toBe('granted')
      } else {
        await client.evaluate(() => {
          const { store } = window
          store.aiChatHistory = [{
            id: 'failed-turn',
            mode: 'agent',
            chatSessionId: store.currentChatSessionId,
            timestamp: Date.now(),
            prompt: 'Retry this',
            requestError: 'Provider failed'
          }]
        })
        await client.getByRole('button', { name: action }).click()
      }
      await expect(client.locator('.ai-stream-output')).toContainText('done')
      expect(await client.evaluate(() => window.notices.length)).toBe(1)
    })
  }

  test('shows and notifies for a final Agent reply with multiple text parts', async () => {
    await client.evaluate(mockDesktopNotifications)
    await client.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name !== 'AIchatWithTools') return run(name, ...args)
        const content = [{ type: 'text', text: 'All ' }, { type: 'text', text: 'done' }]
        return { message: { role: 'assistant', content } }
      }
    })
    const composer = client.locator('.ai-chat-textarea')
    await composer.fill('Multipart reply')
    await composer.press('Enter')
    await expect(client.locator('.ai-stream-output')).toContainText('All done')
    expect(await client.evaluate(() => window.notices.length)).toBe(1)
  })

  test('ignores deleted Agent replies even when earlier messages remain in the chat', async () => {
    await client.evaluate(mockDesktopNotifications)
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs'])
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs', 'list_tabs'])
    const current = await client.evaluate(() => {
      const { store } = window
      store.removeAiHistory(store.aiChatHistory.at(-1).id)
      const original = store.currentChatSessionId
      store.startNewChat()
      const next = store.currentChatSessionId
      window.notices.at(-1).onclick()
      const afterClick = store.currentChatSessionId
      store.loadChatSession(original)
      return { next, afterClick }
    })
    expect(current.afterClick).toBe(current.next)
    await client.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name !== 'AIchatWithTools') return run(name, ...args)
        await new Promise(resolve => { window.finishReply = resolve })
        return { message: { role: 'assistant', content: 'Late answer' } }
      }
    })
    const composer = client.locator('.ai-chat-textarea')
    await composer.fill('Remove before completion')
    await composer.press('Enter')
    await client.waitForFunction(() => !!window.finishReply)
    await client.evaluate(() => {
      window.store.removeAiHistory(window.store.aiChatHistory.at(-1).id)
      window.finishReply()
    })
    await client.waitForFunction(() => !window.store.agentRunning)
    expect(await client.evaluate(() => window.notices.length)).toBe(2)
  })

  test('skips Agent notifications for stopped, failed and empty replies', async () => {
    await client.evaluate(mockDesktopNotifications)
    await requestTool('run_background_command', { command: 'whoami' })
    await expect(dialog).toBeVisible()
    await client.locator('.ai-stop-icon-square').dispatchEvent('click')
    await expectDispatched([])
    await client.evaluate(() => {
      const run = window.pre.runGlobalAsync
      const replies = [{ error: 'Provider failed' }, { message: { role: 'assistant', content: ' ' } }]
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name !== 'AIchatWithTools') return run(name, ...args)
        return replies.shift()
      }
    })
    const composer = client.locator('.ai-chat-textarea')
    for (const prompt of ['Failure', 'Empty']) {
      await composer.fill(prompt)
      await composer.press('Enter')
      await client.waitForFunction(prompt =>
        window.store.aiChatHistory.at(-1)?.prompt === prompt && !window.store.agentRunning, prompt)
    }
    expect(await client.evaluate(() => window.notices)).toHaveLength(0)
  })

  test('groups AI preferences after Terminal and opens the active provider from that page', async () => {
    const providerSettings = 'AI ' + e('settings')
    const providerPicker = client.getByRole('combobox', { name: providerSettings, exact: true })
    const settings = client.locator('.setting-wrap')
    const chatConfig = client.locator('.ai-chat-config-controls')
    const options = client.locator('.ant-select-dropdown:visible')
    await client.evaluate(configureMockAI, { id: 'second-provider', nameAI: 'Second provider' })
    await client.evaluate(() => window.store.openSetting())
    const menu = client.locator('.item-type-setting')
    await expect(menu.locator('.item-list-unit:nth-child(-n + 3) .list-item-title')).toHaveText([
      e('common'), e('terminal'), 'AI'
    ])
    const allowlist = client.getByLabel(e('agentCommandAllowlist'), { exact: true })
    await expect(allowlist).toHaveCount(0)
    await menu.getByText(e('terminal'), { exact: true }).click()
    await expect(allowlist).toHaveCount(0)
    await menu.getByText('AI', { exact: true }).click()
    await expect(allowlist).toBeVisible()
    await expect(settings.getByText('Second provider', { exact: true })).toBeVisible()
    await settings.locator(providerPicker).click()
    await options.getByText('Mock chat provider', { exact: true }).click()

    const autoCompress = settings.getByRole('switch', { name: e('autoCompress'), exact: true })
    await expect(autoCompress).not.toBeChecked()
    await autoCompress.click()
    await client.locator('.alt-close-setting-wrap').click()
    await expect(chatConfig.getByText('Mock chat provider', { exact: true })).toBeVisible()
    await chatConfig.locator(providerPicker).click()
    await options.getByText('Second provider', { exact: true }).click()
    await client.locator('.ai-chat-toolbar').getByRole('button', { name: e('autoCompress') }).click()
    await expect(client.locator('.ai-auto-compress-popover').getByRole('switch')).toBeChecked()
    await expect.poll(() => client.evaluate(async () => {
      const saved = await window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' })
      return saved?.activeAIConfigId
    })).toBe('second-provider')
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    await openAISettings()
    await expect(autoCompress).toBeChecked()
    await expect(settings.getByText('Second provider', { exact: true })).toBeVisible()

    await settings.getByRole('button', { name: providerSettings, exact: true }).click()
    await expect(client.getByRole('tab', { name: providerSettings, exact: true, selected: true })).toBeVisible()
    await expect(client.locator('#nameAI')).toHaveValue('Second provider')
  })

  test('clears a terminal AI suggestion cached while settings are open', async () => {
    await client.waitForFunction(() => window.refsStatic?.has('terminal-suggestions'))
    await client.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = (method, ...args) => {
        if (method !== 'AIchat') return run(method, ...args)
        return new Promise(resolve => {
          window.finishAiSuggestion = () => resolve({ response: '["echo delayed"]' })
        })
      }
      const suggestions = window.refsStatic.get('terminal-suggestions')
      suggestions.openSuggestions({ left: 10, top: 10, cellHeight: 15 }, 'delayed fixture')
    })
    await client.waitForFunction(() =>
      window.refsStatic.get('terminal-suggestions').state.cmd === 'delayed fixture')
    await client.evaluate(() => {
      window.refsStatic.get('terminal-suggestions').getAiSuggestions({ stopPropagation () {} })
    })
    await client.waitForFunction(() => !!window.finishAiSuggestion)
    await openAISettings()
    const cacheRow = client.locator('.preferences-row').filter({ hasText: e('aiSuggestionsCache') })
    await expect(cacheRow).toContainText('· 0')
    await client.evaluate(() => window.finishAiSuggestion())
    await expect(cacheRow).toContainText('· 1')
    await cacheRow.getByRole('button', { name: e('clear'), exact: true }).click()
    await expect(cacheRow).toContainText('· 0')
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    await openAISettings()
    await expect(cacheRow).toContainText('· 0')
  })

  for (const mode of ['Ask', 'Agent']) {
    test(`sends on Enter from chat history in ${mode} mode without opening a card`, async () => {
      const controls = client.locator('.ai-chat-controls')
      await controls.locator('.ant-segmented-item').getByText(mode, { exact: true }).click()
      await expect(controls.getByRole('combobox', { name: e('permission'), exact: true })).toHaveCount(mode === 'Agent' ? 1 : 0)
      const sessionId = await client.evaluate(() => window.store.currentChatSessionId)
      await client.evaluate(() => {
        const run = window.pre.runGlobalAsync
        window.chatRequests = []
        window.pre.runGlobalAsync = async (name, ...args) => {
          if (name === 'AIchat' || name === 'AIchatWithTools') {
            const prompt = name === 'AIchat' ? args[0] : args[0].at(-1).content
            window.chatRequests.push({ name, prompt })
            return name === 'AIchat'
              ? { response: 'Reply received' }
              : { message: { role: 'assistant', content: 'Reply received' } }
          }
          return run(name, ...args)
        }
      })
      const requests = () => client.evaluate(() => window.chatRequests)
      const history = client.locator('.ai-chat-toolbar').getByRole('button', { name: e('history'), exact: true })
      await expect(history).toHaveText('')
      await history.click()
      await expect(client.locator('.ai-chat-sessions-empty')).toBeVisible()
      const composer = client.locator('.ai-chat-textarea')
      await composer.fill('First line')
      await composer.press('Shift+Enter')
      await client.keyboard.insertText('Second line')
      const prompt = 'First line\nSecond line'
      await expect(composer).toHaveValue(prompt)
      expect(await requests()).toEqual([])
      await composer.press('Enter')

      const expected = [{ name: mode === 'Ask' ? 'AIchat' : 'AIchatWithTools', prompt }]
      await expect.poll(requests).toEqual(expected)
      await expect(client.locator('.ai-stream-output')).toContainText('Reply received')
      expect(await client.evaluate(() => window.store.aiChatHistory.at(-1).chatSessionId)).toBe(sessionId)
      await history.click()
      await client.locator('.ai-chat-session-item').click()
      await expect(client.locator('.ai-stream-output')).toContainText('Reply received')
      expect(await requests()).toEqual(expected)

      if (mode === 'Ask') {
        const followUp = 'Second question'
        await composer.fill(followUp)
        await composer.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: true })
        await expect(composer).toHaveValue(followUp)
        expect(await requests()).toEqual(expected)
        await composer.press('Control+Enter')
        await expect(client.locator('.ai-stream-output')).toHaveCount(2)
        expect(await requests()).toEqual([...expected, { name: 'AIchat', prompt: followUp }])
      }
    })
  }

  test('keeps a submitted turn at the history limit and across navigation during the reply', async () => {
    await client.evaluate(() => {
      window.store.aiChatHistory = Array.from({ length: 500 }, (_, i) => ({
        id: 'old-' + i,
        chatSessionId: 'earlier-session',
        timestamp: i + 1,
        prompt: 'Previous question',
        response: 'Previous answer',
        pending: false
      }))
      const run = window.pre.runGlobalAsync
      window.submittedPrompts = []
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name !== 'AIchatWithTools') return run(name, ...args)
        window.submittedPrompts.push(args[0].at(-1).content)
        await new Promise(resolve => { window.finishReply = resolve })
        return { message: { role: 'assistant', content: 'Newest answer' } }
      }
    })
    const prompt = 'Newest question'
    const composer = client.locator('.ai-chat-textarea')
    await composer.fill(prompt)
    await composer.press('Enter')
    const requests = () => client.evaluate(() => window.submittedPrompts)
    await expect.poll(requests).toEqual([prompt])
    const stop = client.locator('.chat-history-item .ai-stop-icon-square')
    await expect(stop).toBeVisible()
    await client.locator('.ai-chat-toolbar').getByRole('button', { name: e('history'), exact: true }).click()
    await client.locator('.ai-chat-session-item').filter({ hasText: prompt }).click()
    await expect(stop).toBeVisible()
    expect(await requests()).toEqual([prompt])

    await client.evaluate(() => window.finishReply())
    await expect(client.locator('.ai-stream-output')).toContainText('Newest answer')
    await expect(stop).toBeHidden()
    const retained = await client.evaluate(() => {
      const entries = window.store.aiChatHistory
      return { count: entries.length, first: entries[0].id, last: entries.at(-1).prompt }
    })
    expect(retained).toEqual({ count: 500, first: 'old-1', last: prompt })
    expect(await requests()).toEqual([prompt])
  })

  test('runs reads without persisting an approval and reviews other uses of the same command', async () => {
    const command = 'whoami'
    await requestTool('list_tabs', {})
    await expectDispatched(['list_tabs'])
    await waitForShellPrompt()
    await requestTool('send_terminal_command', { command })
    await expectDispatched(['list_tabs', command])
    expect(await client.evaluate(() => window.localStorage.getItem('agentCommandAllowlist'))).toBeNull()

    await requestTool('run_background_command', { command })
    await expect(dialog).toContainText('run_background_command')
    await dialog.press('Escape')
    await expectDispatched(['list_tabs', command])

    await requestTool('send_terminal_command', { command, inputOnly: true })
    await expect(dialog).toContainText('inputOnly')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await dialog.press('Escape')
    await expectDispatched(['list_tabs', command])

    // The same foreground read would append to an unfinished terminal command.
    await client.evaluate(() => window.refs.get('term-' + window.store.activeTabId).attachAddon.sendToServer('echo pending'))
    await expect.poll(() => client.evaluate(() => window.store.mcpGetTerminalOutput({ lines: 2 }).output)).toContain('echo pending')
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await dialog.press('Escape')
    await expectDispatched(['list_tabs', command])
    await client.evaluate(() => window.refs.get('term-' + window.store.activeTabId).attachAddon.sendToServer('\x03'))
  })

  test('asks before dispatch when inspection of the terminal throws', async () => {
    await waitForShellPrompt()
    await client.evaluate(() => {
      const session = window.refs.get('term-' + window.store.activeTabId)
      window.shellInspections = 0
      session.startupQueue.getLocalExec = () => {
        window.shellInspections++
        throw new Error('Terminal state unavailable')
      }
    })
    const command = 'whoami'
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    expect(await client.evaluate(() => window.shellInspections)).toBeGreaterThan(0)
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual([])
    await confirm()
    await expectDispatched([command])
  })

  test('asks every time before reading sensitive SFTP or shell paths, including saved commands', async () => {
    const command = 'cat /example/.ssh/id_rsa'
    const remotePath = '/example/.aws/credentials'
    await client.evaluate(() => {
      window.store.mcpSftpReadFile = ({ remotePath }) => {
        window.dispatchedTools.push(remotePath)
        return { content: 'synthetic test content' }
      }
    })
    await openAISettings()
    const allowlist = client.getByLabel(e('agentCommandAllowlist'), { exact: true })
    await allowlist.fill(command)
    await allowlist.blur()
    await client.locator('.alt-close-setting-wrap').click()
    await openAISettings()
    await expect(allowlist).toHaveValue(command)
    await client.locator('.alt-close-setting-wrap').click()
    await waitForShellPrompt()

    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual([])
    await confirm()
    await expectDispatched([command])
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await dialog.press('Escape')
    await expectDispatched([command])

    await requestTool('sftp_read_file', { remotePath })
    await expect(dialog).toContainText(remotePath)
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual([command])
    await confirm()
    await expectDispatched([command, remotePath])
    await requestTool('sftp_read_file', { remotePath })
    await expect(dialog).toContainText(remotePath)
    await dialog.press('Escape')
    await expectDispatched([command, remotePath])
  })

  test('approves once, remembers exact commands and honors edits in AI settings', async () => {
    const command = 'mkdir reports'
    const variant = 'mkdir reports/archive'
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    expect(await client.evaluate(() => window.dispatchedTools)).toEqual([])
    await confirm()
    await expectDispatched([command])

    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await confirm(true)
    await expectDispatched([command, command])

    await requestTool('run_background_command', { command })
    await expectDispatched([command, command, command])
    await requestTool('send_terminal_command', { command: variant })
    await expect(dialog).toContainText(variant)
    await dialog.getByRole('button', { name: /cancel/i }).click()
    await expectDispatched([command, command, command])
    const activity = client.locator('.chat-history-item').last().locator('.ai-activity')
    await expect(activity.locator('summary')).toContainText(e('stopped'))
    await activity.locator('summary').click()
    await expect(activity.locator('.agent-tool-stopped .agent-tool-status')).toHaveText(e('stopped'))

    await requestTool('send_terminal_command', { command, inputOnly: true })
    await expect(dialog).toContainText('inputOnly')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await dialog.press('Escape')
    await expectDispatched([command, command, command])

    await openAISettings()
    const allowlist = client.getByLabel(e('agentCommandAllowlist'), { exact: true })
    await expect(allowlist).toHaveValue(command)
    await allowlist.fill([variant, variant, ''].join('\r\n'))
    await allowlist.blur()
    await client.locator('.alt-close-setting-wrap').click()
    await requestTool('send_terminal_command', { command: variant })
    await expectDispatched([command, command, command, variant])
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await dialog.press('Escape')
    await expectDispatched([command, command, command, variant])
    await client.reload()
    await client.waitForFunction(() => window.store?.activeTabId && !window.store.initLoadingData)
    await openAISettings()
    await expect(allowlist).toHaveValue(variant)
  })

  test('approves once and restores the saved settings list when storage is full', async () => {
    const savedCommand = 'projectctl refresh'
    const label = require('@electerm/electerm-locales').zh_cn.lang.agentCommandAllowlist
    const allowlist = client.getByLabel(label, { exact: true })
    const count = client.locator('#agentCommandCount')
    await client.evaluate(() => {
      window.store.setConfig({ language: 'zh_cn' })
    })
    await openAISettings()
    await allowlist.fill(savedCommand)
    await allowlist.blur()
    await expect(count).toHaveText('1 / 200')
    await client.locator('.alt-close-setting-wrap').click()
    await client.evaluate(() => {
      const original = window.Storage.prototype.setItem
      window.allowlistWriteAttempts = 0
      window.Storage.prototype.setItem = function (key, value) {
        if (this === window.localStorage && key === 'agentCommandAllowlist') {
          window.allowlistWriteAttempts++
          throw new window.DOMException('Storage quota reached', 'QuotaExceededError')
        }
        return original.call(this, key, value)
      }
    })
    const command = 'mkdir reports'
    await requestTool('send_terminal_command', { command })
    await confirm(true)
    await expect(client.locator('.message-item.warning')).toContainText('Approved for this run. The command couldn’t be saved to the allowed commands list.')
    await expectDispatched([command])
    await expect(client.locator('.agent-tool-completed')).toHaveCount(1)
    expect(await client.evaluate(() => window.allowlistWriteAttempts)).toBeGreaterThan(0)

    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await dialog.press('Escape')
    await expectDispatched([command])

    await openAISettings()
    await expect(allowlist).toHaveValue(savedCommand)
    await allowlist.fill([savedCommand, command].join('\n'))
    await allowlist.blur()
    await expect(client.locator('.message-item.error')).toContainText('Couldn’t save this permission setting.')
    await expect(allowlist).toHaveValue(savedCommand)
    await expect(count).toHaveText('1 / 200')
  })

  test('reports a failed change to automatic approval and keeps asking', async () => {
    await client.evaluate(() => {
      const original = window.Storage.prototype.setItem
      window.Storage.prototype.setItem = function (key, value) {
        if (this === window.localStorage && key === 'agentApprovalMode') {
          throw new window.DOMException('Storage quota reached', 'QuotaExceededError')
        }
        return original.call(this, key, value)
      }
    })
    const controls = client.locator('.ai-chat-controls')
    await controls.getByRole('combobox', { name: e('permission'), exact: true }).click()
    await client.locator('.ant-select-dropdown:visible').getByText(e('agentAutoApproval'), { exact: true }).click()
    await expect(client.locator('.message-item.error')).toContainText('Couldn’t save this permission setting.')
    await expect(controls.locator('.ant-select')).toContainText(e('agentManualApproval'))
    await requestTool('sftp_del', { remotePath: '/example.txt' })
    await expect(dialog).toContainText('/example.txt')
    await dialog.press('Escape')
    await expectDispatched([])
  })

  test('can stop a pending non-shell tool and switch to auto approval', async () => {
    const args = { remotePath: '/example.txt' }
    await requestTool('sftp_del', args)
    await expect(dialog).toContainText(args.remotePath)
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    // Trigger the normal stop handler while a modal covers the chat panel.
    await client.locator('.ai-stop-icon-square').dispatchEvent('click')
    await expectDispatched([])

    await openAISettings()
    const settings = client.locator('.setting-wrap')
    await settings.getByRole('combobox', { name: e('permission'), exact: true }).click()
    await expect(settings.locator('label[for="agentApprovalMode"]')).toHaveText(e('permission'))
    await client.locator('.ant-select-dropdown:visible').getByText(e('agentAutoApproval'), { exact: true }).click()
    await client.locator('.alt-close-setting-wrap').click()
    await requestTool('sftp_del', args)
    await expectDispatched([args.remotePath])
    const controls = client.locator('.ai-chat-controls')
    await expect(controls.locator('.ant-select')).toContainText(e('agentAutoApproval'))
    await controls.getByRole('combobox', { name: e('permission'), exact: true }).click()
    await client.locator('.ant-select-dropdown:visible').getByText(e('agentManualApproval'), { exact: true }).click()

    await requestTool('sftp_del', args)
    await expect(dialog).toContainText(args.remotePath)
    await client.evaluate(() => window.store.toggleInfoPanel())
    await expect(client.locator('.ai-chat-textarea')).toBeHidden()
    await expect(dialog).toBeVisible()
    await dialog.press('Escape')
    await expectDispatched([args.remotePath])
  })

  test('starts a real background task with approval and reads its log and status without prompting', async () => {
    test.skip(process.platform === 'win32', 'The background runner uses nohup and a POSIX shell')
    await client.evaluate(() => { Object.assign(window.store, window.realTerminalTools) })
    await waitForShellPrompt()
    const lastToolCall = async () => {
      await client.waitForFunction(() => !window.nextAgentTool && !window.store.agentRunning)
      return client.evaluate(() => window.store.aiChatHistory.at(-1).toolCalls.at(-1))
    }
    const finishedResult = async () => {
      const call = await lastToolCall()
      expect(call.status, call.result).toBe('completed')
      return JSON.parse(call.result)
    }

    const command = 'echo agent-monitor-ready'
    await requestTool('run_background_command', { command })
    await expect(dialog).toContainText(command)
    await confirm()
    const task = await finishedResult()
    const { taskId } = task
    try {
      await expect.poll(() => existsSync(task.exitFile)).toBe(true)
      await waitForShellPrompt()
      await requestTool('get_background_task_log', { taskId, lines: 1 })
      expect((await finishedResult()).output).toBe('agent-monitor-ready')
      await requestTool('get_background_task_status', { taskId })
      expect(await finishedResult()).toMatchObject({ id: taskId, status: 'completed', exitCode: 0 })
      await requestTool('get_background_task_log', { taskId, lines: 'one' })
      expect(await lastToolCall()).toMatchObject({ status: 'error', result: 'Expected a non-negative integer for lines' })

      const pending = 'echo agent-input-pending'
      const terminalLine = () => client.evaluate(() => window.store.mcpGetTerminalOutput({ lines: 1 }).output)
      await client.evaluate(input => window.refs.get('term-' + window.store.activeTabId).attachAddon.sendToServer(input), pending)
      await expect.poll(terminalLine).toContain(pending)
      const originalLine = await terminalLine()
      await requestTool('get_background_task_log', { taskId, lines: 1 })
      expect(await lastToolCall()).toMatchObject({ status: 'error', result: expect.stringContaining('empty POSIX shell prompt') })
      expect(await terminalLine()).toBe(originalLine)
      await expect(dialog).toBeHidden()
    } finally {
      for (const file of [task.logFile, task.pidFile, task.exitFile]) rmSync(file, { force: true })
    }
  })

  test('keeps the reviewed terminal target and honors a revocation in another window', async () => {
    const command = 'projectctl refresh'
    const target = await client.evaluate(() => window.store.activeTabId)
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(target)
    await client.evaluate(() => window.store.mcpOpenLocalTerminal())
    await expect.poll(() => client.evaluate(() => window.store.activeTabId)).not.toBe(target)
    await confirm(true)
    await expectDispatched([command])
    expect(await client.evaluate(() => window.lastTarget)).toBe(target)

    // Load a static asset in a second same-origin window to share browser
    // storage without starting another terminal session.
    const asset = new URL('/icons/folder.svg', client.url()).href
    await app.evaluate(async ({ BrowserWindow }, asset) => {
      const second = new BrowserWindow({ show: false })
      try {
        await second.loadURL(asset)
        await second.webContents.executeJavaScript("localStorage.removeItem('agentCommandAllowlist')")
      } finally {
        second.destroy()
      }
    }, asset)
    await requestTool('send_terminal_command', { command })
    await expect(dialog).toContainText(command)
    await dialog.press('Escape')
    await expectDispatched([command])
  })
})
