const { test, expect, _electron: electron } = require('@playwright/test')
const { createServer } = require('node:net')
const { once } = require('node:events')
const FtpSrv = require('@electerm/ftp-srv')
const appOptions = require('./common/app-options')

test('closing a connected tab asks first when the setting is on', async () => {
  test.setTimeout(100000)
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    const connected = id => page.waitForFunction(id => {
      const { store, refs } = window
      return store?.tabs.find(t => t.id === id)?.status === 'success' &&
        refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData
    }, id, { timeout: 60000 })
    const addTab = async () => {
      const id = await page.evaluate(() => window.store.addTab())
      await connected(id)
      return id
    }
    const tab = id => page.locator(`.tabs .tab[data-id="${id}"]`)
    // The close button only shows while the pointer is over its tab.
    const clickClose = async id => {
      await tab(id).hover()
      await tab(id).locator('.tab-close').click()
    }
    const dialog = page.locator('dialog.custom-modal-wrap')
    const cancel = dialog.locator('.custom-modal-cancel-btn')
    const ok = dialog.locator('.custom-modal-ok-btn')
    const activeId = () => page.evaluate(() => window.store.activeTabId)
    const menu = async (id, text) => {
      await tab(id).click({ button: 'right' })
      await page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item', { hasText: text }).first().click()
    }

    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId, null, { timeout: 60000 })
    const first = await activeId()
    await connected(first)

    await test.step('off by default: closes at once', async () => {
      const id = await addTab()
      await clickClose(id)
      await expect(tab(id)).toHaveCount(0)
      await expect(dialog).toHaveCount(0)
    })

    await page.evaluate(() => window.store.setConfig({ confirmBeforeCloseTab: true }))
    const second = await addTab()

    await test.step('close button: Enter cancels', async () => {
      await clickClose(second)
      await expect(dialog.locator('li')).toHaveCount(1)
      await expect(cancel).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(tab(second)).toHaveCount(1)
    })

    await test.step('middle click asks', async () => {
      await tab(second).click({ button: 'middle' })
      await expect(dialog).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(tab(second)).toHaveCount(1)
    })

    await test.step('Alt+W from the terminal asks once, then closes', async () => {
      await page.evaluate(id => window.refs.get('term-' + id).term.focus(), second)
      await page.keyboard.press('Alt+w')
      await expect(dialog).toHaveCount(1)
      await page.waitForTimeout(600) // longer than the shortcut's throttle
      await page.keyboard.press('Alt+w')
      await page.waitForTimeout(600)
      await expect(dialog).toHaveCount(1)
      await ok.click()
      await expect(dialog).toHaveCount(0)
      await expect(tab(second)).toHaveCount(0)
      expect(await activeId()).toBe(first)
    })

    await test.step('closing several lists only the connected ones', async () => {
      const [a, b, c] = [await addTab(), await addTab(), await addTab()]
      await page.evaluate(id => window.store.updateTab(id, { status: 'processing' }), b)
      await menu(a, 'close tabs on the right')
      await expect(dialog.locator('li')).toHaveCount(1)
      // A connection completed behind the dialog. The first click must
      // leave both tabs open until the updated list has been confirmed.
      await page.evaluate(id => window.store.updateTab(id, { status: 'success' }), b)
      await ok.click()
      await expect(dialog.locator('li')).toHaveCount(2)
      await expect(cancel).toBeFocused()
      await cancel.click()
      await expect(page.locator('.tabs .tab')).toHaveCount(4)

      await menu(a, 'close tabs on the right')
      await ok.click()
      await expect(tab(b)).toHaveCount(0)
      await expect(tab(c)).toHaveCount(0)
      await expect(tab(first)).toHaveCount(1)
      expect(await activeId()).toBe(a)

      await menu(first, 'close other tabs')
      await ok.click()
      await expect(page.locator('.tabs .tab')).toHaveCount(1)
      expect(await activeId()).toBe(first)
    })

    await test.step('rechecking a bulk close only lists surviving targets', async () => {
      const ended = await addTab()
      const pending = await addTab()
      await page.evaluate(id => window.store.updateTab(id, { status: 'processing', title: 'Connecting' }), pending)
      await menu(first, 'close tabs on the right')
      await expect(dialog.locator('li')).toHaveCount(1)

      const added = await page.evaluate(({ ended, pending }) => {
        const { store } = window
        store.mcpCloseTab({ tabId: ended })
        store.updateTab(pending, { status: 'success' })
        return store.mcpOpenLocalTerminal().tabId
      }, { ended, pending })
      await connected(added)
      await ok.click()
      await expect(dialog.locator('li')).toHaveText([/Connecting/])
      await ok.click()
      await expect(tab(pending)).toHaveCount(0)
      await expect(tab(added)).toHaveCount(1)
      await page.evaluate(tabId => window.store.mcpCloseTab({ tabId }), added)
    })

    await test.step('disabling confirmation while a dialog is open prevents a second prompt', async () => {
      const pending = await addTab()
      await addTab()
      await page.evaluate(id => window.store.updateTab(id, { status: 'processing' }), pending)
      await menu(first, 'close tabs on the right')
      await expect(dialog.locator('li')).toHaveCount(1)
      // Another window can update the shared preference during confirmation.
      await page.evaluate(id => {
        window.store.setConfig({ confirmBeforeCloseTab: false })
        window.store.updateTab(id, { status: 'success' })
      }, pending)
      await ok.click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('.tabs .tab')).toHaveCount(1)
      await page.evaluate(() => window.store.setConfig({ confirmBeforeCloseTab: true }))
    })

    await test.step('a pinned tab asks like any other', async () => {
      const id = await addTab()
      await page.evaluate(id => window.store.pinTab(id), id)
      await expect(tab(id).locator('.tab-pin')).toHaveCount(1)
      await clickClose(id)
      await expect(dialog.locator('li')).toHaveCount(1)
      await cancel.click()
      await expect(tab(id)).toHaveCount(1)

      await menu(first, 'close other tabs')
      await expect(dialog.locator('li')).toHaveCount(1)
      await cancel.click()
      await expect(tab(id).locator('.tab-pin')).toHaveCount(1)

      await clickClose(id)
      await ok.click()
      await expect(tab(id)).toHaveCount(0)
      expect(await activeId()).toBe(first)
    })

    await test.step('a disconnected tab closes at once', async () => {
      const id = await addTab()
      await page.evaluate(id => window.store.updateTab(id, { status: 'error' }), id)
      await clickClose(id)
      await expect(tab(id)).toHaveCount(0)
      await expect(dialog).toHaveCount(0)
    })

    await test.step('double click asks when it is set to close', async () => {
      await page.evaluate(() => window.store.setConfig({ tabDoubleClickAction: 'close' }))
      await tab(first).locator('.tab-title').first().dblclick()
      await expect(dialog).toHaveCount(1)
      await cancel.click()
      await expect(tab(first)).toHaveCount(1)
    })

    await test.step('a running transfer asks, also in a disconnected tab', async () => {
      const id = await addTab()
      await page.locator('.session-current .fileManager.type-tab').click()
      await page.waitForFunction(id => window.refs.get('sftp-' + id), id)
      // Hold a download open without a server, driving the real transfer queue.
      await page.evaluate(id => {
        window.sftpClosed = false
        window.refs.get('sftp-' + id).sftp = {
          download ({ onData }) {
            onData(500000)
            return { destroy () {}, pause () {}, resume () {} }
          },
          // Closing the tab closes this connection.
          destroy () { window.sftpClosed = true }
        }
        window.store.addTransferList([{
          id: 'held', tabId: id, typeFrom: 'remote', typeTo: 'local', fromPath: '/source', toPath: id + '-target', fromFile: { size: 1000000 }
        }])
      }, id)
      const transfers = () => page.evaluate(() => window.store.fileTransfers.map(t => [t.id, t.percent]))
      await expect.poll(transfers).toEqual([['held', 50]])
      await page.evaluate(id => window.store.updateTab(id, { status: 'error' }), id)

      await clickClose(id)
      await expect(dialog.locator('li')).toHaveCount(1)
      await cancel.click()
      await expect(dialog).toHaveCount(0)
      await expect(tab(id)).toHaveCount(1)
      expect(await transfers()).toEqual([['held', 50]])
      expect(await page.evaluate(() => window.sftpClosed)).toBe(false)

      await clickClose(id)
      await ok.click()
      await expect(tab(id)).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => window.sftpClosed)).toBe(true)
      await page.evaluate(() => { window.store.fileTransfers = [] })
    })

    await test.step('a tab closed through MCP never asks', async () => {
      const id = await addTab()
      await page.evaluate(id => window.store.mcpCloseTab({ tabId: id }), id)
      await expect(tab(id)).toHaveCount(0)
      await expect(dialog).toHaveCount(0)
    })

    await test.step('the session list asks', async () => {
      // Force overflow even when the display is wide.
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1200, height: 800 })
      })
      const count = 12
      await page.evaluate(count => {
        for (let i = 0; i < count; i++) window.store.addTab()
      }, count)
      await connected(await activeId())
      const id = await activeId()
      const label = await page.evaluate(id => window.store.tabs.find(t => t.id === id).tabCount + '. ', id)
      await page.locator('.session-list-trigger').click()
      const row = page.locator('.session-list-row', { hasText: label })
      await row.hover()
      await row.locator('.session-list-close').click()
      await expect(dialog.locator('li')).toHaveCount(1)
      await ok.click()
      await expect(tab(id)).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.evaluate(id => window.store.removeTabs(t => t.id !== id), first)
      await expect(page.locator('.session-list-trigger')).toHaveCount(0)
    })

    await test.step('leaving the shell closes its tab at once', async () => {
      const id = await addTab()
      await page.evaluate(id => window.refs.get('term-' + id).attachAddon._sendData('exit 0\r'), id)
      await expect(tab(id)).toHaveCount(0, { timeout: 15000 })
      await expect(dialog).toHaveCount(0)
    })

    await test.step('the dialog and the setting use the selected language', async () => {
      const labels = await page.evaluate(() => {
        window.store.setConfig({ language: 'zh_cn' })
        const { sessions, confirmBeforeCloseTab } = window.getLang()
        return { sessions, confirmBeforeCloseTab }
      })
      await clickClose(first)
      await expect(dialog.getByText(labels.sessions, { exact: true })).toBeVisible()
      await cancel.click()

      await page.evaluate(() => window.store.openSetting())
      const toggle = page.locator('#setting-confirmBeforeCloseTab')
      await expect(toggle).toHaveAccessibleName(labels.confirmBeforeCloseTab)
      await expect(toggle).toBeChecked()
      await toggle.click()
      await expect.poll(() => page.evaluate(() => window.store.config.confirmBeforeCloseTab)).toBe(false)
    })
  } finally {
    await app.close()
  }
})

test('close tabs on the right follows the displayed order in one pane', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const { a, b, c, other } = await page.evaluate(() => {
      const { store } = window
      store.setConfig({ confirmBeforeCloseTab: true })
      store.setLayout('c2', false)
      const a = store.activeTabId
      const other = store.addTab(undefined, undefined, 1)
      const b = store.addTab(undefined, undefined, 0)
      const c = store.addTab(undefined, undefined, 0)
      store.updateTab(a, { title: 'Alpha' })
      store.updateTab(b, { title: 'Bravo' })
      store.pinTab(c)
      store.clickTab(a, 0)
      return { a, b, c, other }
    })
    await page.waitForFunction(() => window.store.tabs.every(t => t.status === 'success'))
    const tab = id => page.locator(`.v1 .tabs .tab[data-id="${id}"]`)
    const order = () => page.locator('.v1 .tabs .tab').evaluateAll(nodes => nodes.map(node => node.dataset.id))
    const closeRight = async id => {
      await tab(id).click({ button: 'right' })
      await page.locator('.ant-dropdown:visible .ant-dropdown-menu-item', { hasText: 'close tabs on the right' }).click()
    }
    const dialog = page.locator('dialog.custom-modal-wrap')
    await expect.poll(order).toEqual([c, a, b])
    await closeRight(a)
    await expect(dialog.locator('li')).toHaveText([/Bravo/])
    await dialog.locator('.custom-modal-cancel-btn').click()
    await tab(b).dragTo(tab(a), { targetPosition: { x: 10, y: 15 } })
    await expect.poll(order).toEqual([c, b, a])
    await closeRight(b)
    await expect(dialog.locator('li')).toHaveText([/Alpha/])
    await dialog.locator('.custom-modal-ok-btn').click()
    await expect.poll(order).toEqual([c, b])
    expect(await page.evaluate(() => window.store.activeTabId0)).toBe(b)

    // The pinned tab was created last but everything else is to its right.
    await closeRight(c)
    await expect(dialog.locator('li')).toHaveText([/Bravo/])
    await dialog.locator('.custom-modal-ok-btn').click()
    await expect.poll(order).toEqual([c])
    expect(await page.evaluate(() => window.store.activeTabId1)).toBe(other)
    await expect(page.locator(`.v2 .tabs .tab[data-id="${other}"]`)).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('loading a workspace asks from the menu, not at startup', async () => {
  test.setTimeout(100000)
  let app
  const launch = async () => {
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId, null, { timeout: 60000 })
    return page
  }
  const connected = page => page.waitForFunction(() => {
    const { tabs } = window.store
    return tabs.length && tabs.every(t => t.status === 'success')
  }, null, { timeout: 60000 })
  const state = page => page.evaluate(() => ({
    layout: window.store.layout,
    tabs: window.store.tabs.map(t => [t.srcId || '', t.batch])
  }))
  try {
    let page = await launch()
    const dialog = page.locator('dialog.custom-modal-wrap')
    const load = async () => {
      const item = page.locator('.workspace-item', { hasText: 'two columns' })
      if (!await item.isVisible()) {
        await page.locator('.tabs .layout-dd-icon').first().click()
        await page.locator('.layout-workspace-dropdown .ant-tabs-tab', { hasText: 'Workspaces' }).click()
      }
      await item.click()
    }
    await connected(page)
    await page.evaluate(() => {
      const { store } = window
      store.addItems([{ id: 'saved', title: 'saved', type: 'local' }], 'bookmarks')
      store.addItem({ id: 'ws', name: 'two columns', layout: 'c2', tabsByBatch: { 1: [{ srcId: 'saved' }] } }, 'workspaces')
      store.setConfig({ confirmBeforeCloseTab: true, onStartSessions: 'ws' })
      store.addTab()
    })
    await connected(page)
    const before = await state(page)
    expect(before.tabs).toHaveLength(2)
    const ids = () => page.evaluate(() => window.store.tabs.map(t => t.id))
    const idsBefore = await ids()

    await test.step('cancel keeps the tabs and the layout', async () => {
      await load()
      await expect(dialog).toHaveCount(1)
      await expect(dialog.locator('li')).toHaveCount(2)
      await dialog.locator('.custom-modal-cancel-btn').click()
      await expect(dialog).toHaveCount(0)
      expect(await state(page)).toEqual(before)
      expect(await ids()).toEqual(idsBefore)
    })

    await test.step('a terminal opened during confirmation needs approval too', async () => {
      await load()
      await expect(dialog.locator('li')).toHaveCount(2)
      const added = await page.evaluate(() => window.store.mcpOpenLocalTerminal().tabId)
      await connected(page)
      await dialog.locator('.custom-modal-ok-btn').click()
      await expect(dialog.locator('li')).toHaveCount(3)
      await expect(dialog.locator('li').last()).toContainText('[mcp]')
      await dialog.locator('.custom-modal-cancel-btn').click()
      expect(await ids()).toEqual([...idsBefore, added])
      expect((await state(page)).layout).toBe(before.layout)
    })

    const loaded = { layout: 'c2', tabs: [['saved', 1]] }
    await test.step('confirming loads it', async () => {
      await load()
      await dialog.locator('.custom-modal-ok-btn').click()
      await expect(dialog).toHaveCount(0)
      await expect.poll(() => state(page)).toEqual(loaded)
    })

    await test.step('with no connected tab it loads at once', async () => {
      await connected(page)
      const [old] = await ids()
      await page.evaluate(id => window.store.updateTab(id, { status: 'error' }), old)
      await load()
      await expect.poll(async () => (await ids()).includes(old)).toBe(false)
      expect(await state(page)).toEqual(loaded)
      await expect(dialog).toHaveCount(0)
    })

    await test.step('the calls used at startup never ask, even with connected tabs', async () => {
      for (const call of ['loadWorkspace', 'loadWorkspaceState']) {
        await connected(page)
        const [old] = await ids()
        await page.evaluate(call => {
          const { store } = window
          store[call](call === 'loadWorkspace' ? 'ws' : store.getCurrentWorkspaceState())
        }, call)
        await expect(dialog).toHaveCount(0)
        expect(await ids()).not.toContain(old)
        expect(await state(page)).toEqual(loaded)
      }
    })

    await test.step('a workspace set to open at startup loads', async () => {
      await expect.poll(() => page.evaluate(() =>
        window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' })
      )).toMatchObject({ confirmBeforeCloseTab: true, onStartSessions: 'ws' })
      await app.close()
      page = await launch()
      await connected(page)
      expect(await state(page)).toEqual(loaded)
      await expect(page.locator('dialog.custom-modal-wrap')).toHaveCount(0)
    })
  } finally {
    await app?.close()
  }
})

test('close confirmation follows the protocol connection through network changes', async () => {
  const app = await electron.launch(appOptions)
  // Accept TCP connections without completing any desktop handshake.
  const peers = []
  const server = createServer(socket => {
    peers.push(socket)
    socket.on('error', () => {}) // a client can reset a pending handshake
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address()
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    await page.evaluate(() => window.store.setConfig({ confirmBeforeCloseTab: true }))
    const dialog = page.locator('dialog.custom-modal-wrap')
    const open = async type => {
      const count = peers.length
      const id = await page.evaluate(({ type, port }) => window.store.addTab({
        type, host: '127.0.0.1', port, username: 'test', nativeRdp: false, nla: false
      }), { type, port })
      await expect.poll(() => peers.length, { timeout: 20000 }).toBe(count + 1)
      return id
    }
    const close = id => page.evaluate(id => window.store.closeTab(id), id)
    const status = id => page.evaluate(id => window.store.tabs.find(t => t.id === id)?.status, id)
    for (const type of ['vnc', 'rdp', 'spice']) {
      await test.step(`${type} closes during the handshake`, async () => {
        const id = await open(type)
        expect(await status(id)).toBe('processing')
        await close(id)
        expect(await status(id)).toBeUndefined()
        await expect(dialog).toHaveCount(0)
      })
    }

    const id = await open('telnet')
    const peer = peers.at(-1)
    let received = ''
    peer.on('data', data => { received += data })
    peer.write('ready\r\n')
    await expect.poll(() => status(id)).toBe('success')
    await page.evaluate(id => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
      window.refs.get('term-' + id).attachAddon._sendData('still-live\r')
    }, id)
    await expect.poll(() => received).toContain('still-live')
    await close(id)
    await expect(dialog.locator('li')).toHaveCount(1)
    await dialog.locator('.custom-modal-cancel-btn').click()
    peer.end()
    await expect.poll(() => status(id)).toBe('error')
    await close(id)
    expect(await status(id)).toBeUndefined()
    await expect(dialog).toHaveCount(0)
  } finally {
    for (const peer of peers) peer.destroy()
    server.close()
    await app.close()
  }
})

test('an FTP tab asks while connected, and not after a failed reconnect', async () => {
  test.setTimeout(100000)
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(resolve => probe.close(resolve))
  const server = new FtpSrv({ url: `ftp://127.0.0.1:${port}`, pasv_url: '127.0.0.1', anonymous: false })
  let accept = true
  server.on('login', (login, resolve, reject) => {
    accept ? resolve({ root: test.info().outputPath() }) : reject(new Error('refused'))
  })
  require('node:fs').mkdirSync(test.info().outputPath(), { recursive: true })
  await server.listen()
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId, null, { timeout: 60000 })
    const id = await page.evaluate(port => {
      const { store } = window
      store.setConfig({ confirmBeforeCloseTab: true })
      return store.addTab({
        type: 'ftp', title: 'files', host: '127.0.0.1', port, user: 'test', password: 'test', status: 'processing'
      })
    }, port)
    const flag = id => page.evaluate(id => window.store.tabs.find(t => t.id === id)?.sftpCreated, id)
    const dialog = page.locator('dialog.custom-modal-wrap')
    await expect.poll(() => flag(id), { timeout: 20000 }).toBe(true)
    const moving = page.evaluate(id => window.store.moveTabToNewWindow(id), id)
    await expect(dialog).toContainText('reconnect')
    await dialog.locator('.custom-modal-cancel-btn').click()
    expect(await moving).toBe(false)
    expect(await flag(id)).toBe(true)
    expect(app.windows()).toHaveLength(1)
    await page.evaluate(id => window.store.closeTab(id), id)
    await expect(dialog.locator('li')).toHaveCount(1)
    await dialog.locator('.custom-modal-cancel-btn').click()
    await expect(dialog).toHaveCount(0)

    accept = false
    const next = await page.evaluate(id => window.store.reloadTab(id).id, id)
    await expect.poll(() => flag(next), { timeout: 20000 }).toBe(false)
    await page.evaluate(id => window.store.closeTab(id), next)
    await expect(page.locator(`.tabs .tab[data-id="${next}"]`)).toHaveCount(0)
    await expect(dialog).toHaveCount(0)
  } finally {
    await app.close()
    await server.close()
  }
})
