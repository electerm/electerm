const { _electron: electron, test, expect } = require('@playwright/test')
const { join } = require('node:path')
const appOptions = require('./common/app-options')

test.setTimeout(90000)

async function ready (page) {
  await page.waitForFunction(() => window.watchbookmarks && window.store.configLoaded, null, { timeout: 15000 })
}

async function twoWindows (app) {
  const first = await app.firstWindow()
  await ready(first)
  const opened = app.waitForEvent('window')
  await first.evaluate(() => window.pre.runGlobalAsync('newWindow'))
  const second = await opened
  await ready(second)
  return [first, second]
}

test('a reloading window uses peer edits made after its startup reads and before mounting', async () => {
  const app = await electron.launch(appOptions)
  const { promise: paused, resolve: resume } = Promise.withResolvers()
  try {
    const [first, peer] = await twoWindows(app)
    await peer.evaluate(() => {
      const { store } = window
      store.addItems(['old', 'new'].map(id => ({ id, type: 'local', title: id })), 'bookmarks')
      store.setConfig({ onStartSessions: ['old'] })
    })
    await first.waitForFunction(() => window.store.bookmarksMap.has('new') && window.store.config.onStartSessions[0] === 'old')
    // Pause only the UI bundle. basic.js can still read the profile and
    // receive changes from the other window before the store exists.
    await first.route('**/js/electerm-*.js', async route => {
      await paused
      await route.continue()
    })
    await first.reload({ waitUntil: 'commit' })
    await first.waitForFunction(() => window.et?.desktopStartup, null, { timeout: 10000 })
    await first.evaluate(async () => {
      const { init, tables } = window.et.desktopStartup
      await Promise.all([init, tables])
      window.changes = []
      window.pre.ipcOnEvent('profile-change', (_, name) => window.changes.push(name))
    })
    await peer.evaluate(() => {
      window.store.editItem('new', { title: 'updated' }, 'bookmarks')
      window.store.setConfig({ onStartSessions: ['new'] })
    })
    await first.waitForFunction(() => window.changes.includes('bookmarks') && window.changes.includes('config'))
    resume()
    await ready(first)
    expect(await first.evaluate(() => window.store.tabs.map(t => [t.srcId, t.title]))).toEqual([['new', 'updated']])
  } finally {
    resume()
    await app.close()
  }
})

test('two windows keep independent edits and apply later saves without reviving deleted bookmarks', async () => {
  const app = await electron.launch(appOptions)
  try {
    const pages = await twoWindows(app)
    const [first, second] = pages
    const tokens = await Promise.all(pages.map(page => page.evaluate(() => window.store.config.tokenElecterm)))
    expect(tokens[0]).not.toBe(tokens[1])
    await Promise.all(pages.map((page, i) => page.evaluate(i => {
      window.store.setConfig(i ? { fontSize: 21 } : { scrollback: 4567 })
      window.store.addItem({ id: 'probe-' + i, title: 'initial', type: 'local' }, 'bookmarks')
      window.store.addAddressBookmark({ id: 'folder-' + i, host: '', addr: '/home/' + i })
    }, i)))
    for (const [i, page] of pages.entries()) {
      await expect.poll(() => page.evaluate(() => {
        const { store } = window
        return [store.config.fontSize, store.config.scrollback, store.config.tokenElecterm,
          store.bookmarksMap.has('probe-0'), store.bookmarksMap.has('probe-1'),
          store.addressBookmarksLocal.map(item => item.id).sort()]
      })).toEqual([21, 4567, tokens[i], true, true, ['folder-0', 'folder-1']])
    }
    // Both windows edit the same title. Only the first also edits the color.
    await second.evaluate(() => window.watchbookmarks.stop())
    await first.evaluate(() => window.store.editItem('probe-0', { title: 'first', color: 'blue' }, 'bookmarks'))
    const saved = () => first.evaluate(() => window.pre.runGlobalAsync('dbAction', 'bookmarks', 'findOne', { _id: 'probe-0' }))
    await expect.poll(saved).toMatchObject({ title: 'first' })
    await second.evaluate(() => {
      window.store.editItem('probe-0', { title: 'last' }, 'bookmarks')
      window.watchbookmarks.start()
    })
    await expect.poll(saved).toMatchObject({ title: 'last', color: 'blue' })
    for (const page of pages) {
      await expect.poll(() => page.evaluate(() => window.store.bookmarksMap.get('probe-0')))
        .toMatchObject({ title: 'last', color: 'blue' })
    }
    await second.evaluate(() => window.watchbookmarks.stop())
    await first.evaluate(() => window.store.delItem({ id: 'probe-0' }, 'bookmarks'))
    await expect.poll(saved).toBeNull()
    await second.evaluate(() => {
      window.store.editItem('probe-0', { title: 'stale' }, 'bookmarks')
      window.watchbookmarks.start()
    })
    await expect.poll(() => second.evaluate(() => window.store.bookmarksMap.has('probe-0'))).toBe(false)
    expect(await saved()).toBeNull()
    const config = await first.evaluate(() => window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' }))
    expect(config).toMatchObject({ fontSize: 21, scrollback: 4567 })
    expect(config).not.toHaveProperty('tokenElecterm')
    // Reload the same WebContents without waiting for its last save.
    await first.evaluate(() => {
      window.store.setConfig({ scrollback: 5678 })
      window.et.flushConfig()
    })
    await first.reload()
    await ready(first)
    expect(await first.evaluate(() => window.store.config.scrollback)).toBe(5678)
  } finally {
    await app.close()
  }
})

test('a peer can edit and delete an SSH bookmark after its authentication type is inferred', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    // Exclude the startup folder repair from this import's upload count.
    await Promise.all([first, second].map(page => page.waitForFunction(() =>
      window.store.autoSyncReady && !window.et.profileBusy())))
    for (const page of [first, second]) {
      await page.evaluate(() => {
        window.uploadCount = 0
        window.store.uploadSettingAll = async () => { window.uploadCount++ }
      })
    }
    await first.evaluate(() => window.store.setConfig({
      syncSetting: { autoSync: true, autoSyncInterval: 0, autoSyncDirection: 'upload' }
    }))
    await second.waitForFunction(() => window.store.config.syncSetting.autoSync && !window.et.profileBusy())
    await first.evaluate(() => window.store.addSshConfigs([{
      type: 'ssh', host: 'imported.example', privateKeyPath: '/fixture/key'
    }]))
    const bookmark = page => page.evaluate(() => window.store.bookmarks.find(b => b.host === 'imported.example'))
    await expect.poll(() => bookmark(second)).toMatchObject({ authType: 'privateKey' })
    await first.waitForFunction(() => window.uploadCount && !window.et.profileBusy())
    await second.waitForFunction(() => !window.et.profileBusy())
    // Wait behind both windows' outstanding uploads before counting.
    await first.evaluate(() => navigator.locks.request('electerm-auto-sync', () => {}))
    expect(await Promise.all([first, second].map(page => page.evaluate(() => window.uploadCount)))).toEqual([1, 0])
    const { id } = await bookmark(second)
    await second.evaluate(id => window.store.editItem(id, { username: 'edited' }, 'bookmarks'), id)
    await expect.poll(() => bookmark(first)).toMatchObject({ username: 'edited' })
    await second.evaluate(id => window.store.delItem({ id }, 'bookmarks'), id)
    await expect.poll(() => bookmark(first)).toBeUndefined()
  } finally {
    await app.close()
  }
})

test('closing the importing window between watcher restarts cannot leave a partial backup for sync', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await Promise.all([first, second].map(page => page.waitForFunction(() =>
      window.store.autoSyncReady && !window.et.profileBusy())))
    await second.evaluate(() => {
      window.uploads = []
      window.store.uploadSettingAll = async () => {
        window.uploads.push([window.store.bookmarkGroups.some(g => g.id === 'imported-group'), window.store.config.fontSize])
      }
      window.store.setConfig({
        syncSetting: { autoSync: true, autoSyncInterval: 5, autoSyncDirection: 'upload' }
      })
    })
    await first.waitForFunction(() => window.store.config.syncSetting.autoSync && !window.et.profileBusy())
    await first.evaluate(() => {
      // Simulate minimizing the importing window between watcher restarts.
      const watcher = window.watchbookmarks
      const start = watcher.start
      watcher.start = () => {
        watcher.start = start
        start()
        window.requestAnimationFrame = () => {}
        window.pausedImport = true
      }
      window.importDone = window.store.importAll({
        fileContent: JSON.stringify({
          bookmarks: [{ id: 'imported', host: 'imported.example' }],
          bookmarkGroups: [{ id: 'imported-group', bookmarkIds: ['imported'] }],
          config: { fontSize: 23 }
        })
      })
    })
    await first.waitForFunction(() => window.pausedImport, null, { polling: 50 })
    await second.waitForFunction(() => window.store.bookmarksMap.has('imported') && !window.et.profileBusy())
    const upload = () => second.evaluate(async () => {
      await window.store.runAutoSync(5)
      return window.uploads
    })
    expect(await upload()).toEqual([])
    const closed = first.waitForEvent('close')
    await first.evaluate(() => { window.pre.runGlobalAsync('closeApp', 'exit') })
    await closed
    // The close event can precede Chromium releasing the import's Web Lock.
    // Interval sync uses ifAvailable and would skip that attempt.
    await second.evaluate(() => navigator.locks.request('electerm-auto-sync', () => {}))
    expect(await upload()).toEqual([[true, 23]])
  } finally {
    await app.close()
  }
})

test('a peer can edit an imported numeric bookmark ID in the SSH form', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await first.evaluate(async () => {
      const fileContent = JSON.stringify({
        bookmarks: [
          { _id: 42, title: 'Numeric', type: 'ssh', host: 'legacy.example', username: 'tester' },
          { _id: '42', title: 'Text ID', type: 'ftp', host: 'ftp.example' }
        ],
        bookmarkGroups: [
          { id: 'default', title: 'Home', bookmarkIds: [], bookmarkGroupIds: [] },
          { id: 17, title: 'Imported', bookmarkIds: [42, '42'], bookmarkGroupIds: [] }
        ]
      })
      await window.store.importAll({ fileContent })
    })
    const bookmark = page => page.evaluate(() => window.store.bookmarksMap.get(42))
    await expect.poll(() => bookmark(second)).toMatchObject({ host: 'legacy.example' })
    await second.evaluate(() => {
      window.store.expandedKeys = []
      window.store.onNewSsh()
    })
    const row = id => second.locator(`.setting-wrap .tree-item[data-item-id="${id}"] .tree-item-title`)
    await row(17).click()
    const numeric = row(42).filter({ hasText: 'Numeric' })
    await numeric.click()
    const host = second.locator('#ssh-form_host')
    await expect(host).toHaveValue('legacy.example')
    await row('42').filter({ hasText: 'Text ID' }).click()
    await expect(second.locator('#ftp-form_host')).toHaveValue('ftp.example')
    await numeric.click()
    await expect(host).toHaveValue('legacy.example')
    // The port and color shown by the form are defaults absent from the
    // imported row. A title-only save must leave the peer's edits intact.
    await first.evaluate(async () => {
      window.store.editItem(42, { host: 'peer.example', port: 2222, color: '#123456' }, 'bookmarks')
      await window.et.waitForProfileSaves()
    })
    await second.locator('#ssh-form_title').fill('Renamed')
    await second.locator('#ssh-form .bf-actions button:has(.anticon-save)').click()
    await expect.poll(() => bookmark(first)).toMatchObject({
      title: 'Renamed', host: 'peer.example', port: 2222, color: '#123456'
    })
    await host.fill('edited.example')
    await second.locator('#ssh-form .bf-actions button:has(.anticon-save)').click()
    await expect.poll(() => bookmark(first)).toMatchObject({ id: 42, host: 'edited.example' })
    expect(await first.evaluate(() => window.store.bookmarkGroups.find(g => g.id === 17).bookmarkIds)).toEqual([42, '42'])
    await second.evaluate(() => {
      const { store } = window
      store.hideSettingModal()
      store.setConfig({ doubleClickToOpenBookmark: true })
      store.pinned = true
      store.setOpenedSideBar('bookmarks')
      window.opened = []
      store.openBookmarks = ids => window.opened.push(...ids)
    })
    await second.locator('.sidebar-panel-bookmarks .tree-item[data-item-id="42"] .tree-item-title')
      .filter({ hasText: 'Renamed' }).dblclick()
    expect(await second.evaluate(() => window.opened)).toEqual([42])
  } finally {
    await app.close()
  }
})

test('explicit bookmark replacement includes unchanged matches and ignores unlisted rows', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    const rows = ['same', 'renamed', 'other'].map(id => ({ id, type: 'ssh', host: 'original.example', proxy: '' }))
    await first.evaluate(rows => window.store.addItems(rows, 'bookmarks'), rows)
    await second.waitForFunction(() => window.store.bookmarksMap.has('other'))
    await second.evaluate(() => window.store.onNewSsh())
    const toolbar = second.locator('.setting-tabs-bookmarks .upload-bookmark-icon').first()
    await expect(toolbar).toBeVisible()
    await first.evaluate(async rows => {
      for (const { id } of rows) window.store.editItem(id, { host: 'peer.example', description: 'peer' }, 'bookmarks')
      await window.et.waitForProfileSaves()
    }, rows)
    await second.waitForFunction(() => window.et.profileBusy())
    await app.evaluate(({ ipcMain }, bookmarks) => {
      ipcMain.removeHandler('show-open-dialog-sync')
      ipcMain.handle('show-open-dialog-sync', () => ({ fileContent: JSON.stringify(bookmarks) }))
    }, [rows[0], { ...rows[1], title: 'Imported' }])
    await toolbar.locator('xpath=../../..').locator('.ant-dropdown-trigger').first().hover()
    await second.getByText('Import and replace bookmarks with matching IDs', { exact: true }).click()
    await expect.poll(() => first.evaluate(() => ['same', 'renamed', 'other'].map(id => {
      const { host, title, description } = window.store.bookmarksMap.get(id)
      return [host, title, description]
    }))).toEqual([
      ['original.example', undefined, undefined],
      ['original.example', 'Imported', undefined],
      ['peer.example', undefined, 'peer']
    ])
  } finally {
    await app.close()
  }
})

test('a backup restores explicit preferences even when the importing window still shows them', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    const fontSize = await first.evaluate(() => {
      window.store.openSettingSync()
      return window.store.config.fontSize
    })
    await second.evaluate(async value => {
      window.store.setConfig({ fontSize: value + 1 })
      await window.et.waitForProfileSaves()
    }, fontSize)
    await first.waitForFunction(() => window.et.profileBusy())
    expect(await first.evaluate(() => window.store.config.fontSize)).toBe(fontSize)
    await first.evaluate(value => window.store.importAll({
      fileContent: JSON.stringify({ config: { fontSize: value } })
    }), fontSize)
    await expect.poll(() => second.evaluate(() => window.store.config.fontSize)).toBe(fontSize)
  } finally {
    await app.close()
  }
})

test('replacement imports keep generated and legacy IDs stable across windows', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    const saved = await first.evaluate(async () => {
      const { store } = window
      const quickCommands = [{ name: 'one' }, { name: 'two' }, { _id: 'legacy', name: 'three' }]
      await store.importAll({ fileContent: JSON.stringify({ quickCommands }) })
      return store.quickCommands
    })
    expect(saved.map(cmd => cmd.name)).toEqual(['one', 'two', 'three'])
    expect(saved.every(cmd => cmd.id)).toBe(true)
    expect(new Set(saved.map(cmd => cmd.id)).size).toBe(3)
    expect(saved[2].id).toBe('legacy')
    await expect.poll(() => second.evaluate(() => window.store.quickCommands)).toEqual(saved)
    await second.evaluate(id => window.store.editItem(id, { name: 'edited' }, 'quickCommands'), saved[0].id)
    await expect.poll(() => first.evaluate(() => window.store.quickCommands[0].name)).toBe('edited')
  } finally {
    await app.close()
  }
})

test('restore keeps distinct bookmark sessions across app quit and forgets a closed window', async () => {
  let app = await electron.launch(appOptions)
  try {
    const pages = await twoWindows(app)
    await pages[0].evaluate(() => {
      const { store } = window
      store.addItems(['one', 'two'].map(id => ({ id, type: 'local', title: id })), 'bookmarks')
    })
    await pages[1].waitForFunction(() => window.store.bookmarksMap.has('two'))
    for (const [i, page] of pages.entries()) {
      await page.evaluate(id => {
        window.store.removeTabs(() => true)
        window.store.onSelectBookmark(id)
        window.store.expandedKeys = [id]
      }, i ? 'two' : 'one')
    }
    // Preferences must keep its draft baseline while session persistence
    // follows the committed setting, even if we quit with the editor open.
    await pages[1].evaluate(() => window.store.openSetting())
    await pages[0].evaluate(() => window.store.setConfig({ restoreSessionOnStart: true }))
    await expect.poll(() => pages[1].evaluate(async () => {
      const saved = await window.pre.runGlobalAsync('windowStorage')
      return !!saved?.['startup-workspace:1']
    })).toBe(true)
    expect(await pages[1].evaluate(() => window.store.config.restoreSessionOnStart)).toBe(false)
    // Another profile may take the previous backend port on restart.
    const port = Number(new URL(pages[0].url()).port)
    await app.close()
    app = await electron.launch({
      args: appOptions.args,
      env: { ...appOptions.env, E2E_SERVER_PORT: String(port + 1) }
    })
    await expect.poll(() => app.windows().length).toBe(2)
    const restored = app.windows()
    await Promise.all(restored.map(ready))
    expect(Number(new URL(restored[0].url()).port)).not.toBe(port)
    const tabs = page => page.evaluate(() => window.store.tabs.map(tab => tab.srcId))
    expect((await Promise.all(restored.map(tabs))).sort()).toEqual([['one'], ['two']])
    for (const page of restored) {
      expect(await page.evaluate(() => window.store.expandedKeys)).toEqual(await tabs(page))
    }
    const remaining = await tabs(restored[1])
    const closed = restored[0].waitForEvent('close')
    await restored[0].evaluate(() => { window.pre.runGlobalAsync('closeApp') })
    await closed
    // Reuse the closed slot but quit before the new window has a session.
    await restored[1].evaluate(() => window.pre.runGlobalAsync('setPassword', 'restore-test'))
    const opened = app.waitForEvent('window')
    await restored[1].evaluate(() => window.pre.runGlobalAsync('newWindow'))
    await expect((await opened).locator('.login-wrap input')).toBeVisible()
    await app.close()
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.locator('.login-wrap input').fill('restore-test')
    await page.locator('.login-wrap input').press('Enter')
    await ready(page)
    expect(await tabs(page)).toEqual(remaining)
    expect(app.windows()).toHaveLength(1)
  } finally {
    await app.close()
  }
})

test('a fresh window reusing a closed slot starts with a clean layout and sidebar', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await second.evaluate(() => {
      const { store } = window
      store.setLayout('c2')
      store.handlePin()
      store.loadChatSession('old-chat')
    })
    await expect.poll(() => second.evaluate(() => window.pre.runGlobalAsync('windowStorage'))).toMatchObject({
      'layout:1': 'c2', 'sidebar-pinned:1': 'true', 'last-ai-chat-session-id:1': 'old-chat'
    })
    const closed = second.waitForEvent('close')
    await second.evaluate(() => { window.pre.runGlobalAsync('closeApp') })
    await closed
    const opened = app.waitForEvent('window')
    await first.evaluate(() => window.pre.runGlobalAsync('newWindow'))
    const fresh = await opened
    const check = async () => {
      await ready(fresh)
      expect(await fresh.evaluate(() => {
        const { layout, pinned, currentChatSessionId, tabs } = window.store
        return [layout, pinned, currentChatSessionId, tabs.length]
      })).toEqual(['c1', false, '', 1])
    }
    await check()
    await fresh.reload()
    await check()
  } finally {
    await app.close()
  }
})

test('different data profiles reusing a Chromium directory keep sessions and local favorites separate', async () => {
  let app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await ready(first)
    await first.evaluate(() => {
      const { store } = window
      store.addItem({ id: 'one', type: 'local', title: 'first' }, 'bookmarks')
      store.setConfig({ restoreSessionOnStart: true, leftSideBarIcons: ['bookmarks'] })
      store.removeTabs(() => true)
      store.onSelectBookmark('one')
      window.localStorage.setItem('local-addr-bookmark-keys', JSON.stringify([{ id: 'old', host: '', addr: '/old' }]))
    })
    await first.waitForFunction(() => !window.et.profileBusy())
    const port = Number(new URL(first.url()).port)
    await app.close()
    app = await electron.launch({
      args: appOptions.args,
      env: { ...appOptions.env, DATA_PATH: join(appOptions.env.HOME, 'other') }
    })
    const other = await app.firstWindow()
    await ready(other)
    expect(await other.evaluate(() => window.store.addressBookmarksLocal)).toEqual([])
    await app.close()
    // A normal edit on a new port must not count as importing the old list.
    app = await electron.launch({
      args: appOptions.args,
      env: { ...appOptions.env, E2E_SERVER_PORT: String(port + 1) }
    })
    const alternate = await app.firstWindow()
    await ready(alternate)
    expect(await alternate.evaluate(() => window.store.addressBookmarksLocal)).toEqual([])
    await alternate.evaluate(() => window.store.addAddressBookmark({ id: 'new', host: '', addr: '/new' }))
    await app.close()
    app = await electron.launch(appOptions)
    const restored = await app.firstWindow()
    await ready(restored)
    expect(await restored.evaluate(() => window.store.tabs.map(tab => tab.srcId))).toEqual(['one'])
    expect(await restored.evaluate(() => window.store.addressBookmarksLocal.map(f => f.id))).toEqual(['new', 'old'])
    expect(await restored.evaluate(() => window.localStorage.getItem('local-addr-bookmark-keys'))).toBeNull()
    expect(await restored.evaluate(() => window.store.config.leftSideBarIcons)).toEqual(['bookmarks'])
  } finally {
    await app.close()
  }
})

test('a new bookmark saved to a deleted group remains visible in the default group', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await first.evaluate(() => window.store.addBookmarkGroup({
      id: 'gone', title: 'Temporary', bookmarkIds: [], bookmarkGroupIds: []
    }))
    await second.waitForFunction(() => window.store.bookmarkGroups.some(g => g.id === 'gone'))
    // Let the one-time startup group repair finish before opening the form.
    await second.waitForFunction(() => window.store.autoSyncReady)
    await second.evaluate(() => {
      window.store.currentBookmarkGroupId = 'gone'
      window.store.onNewSsh()
    })
    await second.locator('#ssh-form_host').fill('saved.example')
    await second.locator('#ssh-form_username').fill('account')
    await first.evaluate(() => window.store.delBookmarkGroup({ id: 'gone' }))
    await second.waitForFunction(() => window.et.profileBusy())
    await second.locator('#ssh-form .bf-actions button:has(.anticon-save)').click()
    await second.waitForFunction(() => window.store.bookmarkGroups.find(g => g.id === 'gone')?.bookmarkIds.length)
    await second.evaluate(() => window.store.hideSettingModal())
    for (const page of [first, second]) {
      await expect.poll(() => page.evaluate(() => {
        const { bookmarks, bookmarkGroups } = window.store
        const id = bookmarks.find(b => b.host === 'saved.example')?.id
        return bookmarkGroups.filter(g => g.bookmarkIds.includes(id)).map(g => g.id)
      })).toEqual(['default'])
    }
  } finally {
    await app.close()
  }
})

test('saving history to a folder deleted by a peer keeps the bookmark visible', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await first.evaluate(() => window.store.addBookmarkGroup({
      id: 'target', title: 'Temporary', bookmarkIds: [], bookmarkGroupIds: []
    }))
    await second.waitForFunction(() => window.store.bookmarkGroups.some(g => g.id === 'target'))
    await second.evaluate(() => {
      const { store } = window
      store.history = [{ id: 'recent', tab: { host: 'history.example', type: 'ssh' } }]
      store.setOpenedSideBar('bookmarks')
      store.handleSidebarPanelTab('history')
    })
    const row = second.locator('.sidebar-panel-history .item-list-unit').first()
    await row.locator('.list-item-bookmark').dispatchEvent('click')
    await second.locator('.bookmark-from-history-modal .ant-select').click()
    await second.locator('.ant-select-dropdown').getByText('Temporary', { exact: true }).click()
    await first.evaluate(() => window.store.delBookmarkGroup({ id: 'target' }))
    await second.waitForFunction(() => !window.store.bookmarkGroups.some(g => g.id === 'target'))
    await second.locator('.custom-modal-footer-buttons .ant-btn-primary').click()
    await expect.poll(() => second.evaluate(() => {
      const { bookmarks, bookmarkGroups } = window.store
      const id = bookmarks.find(b => b.host === 'history.example')?.id
      return bookmarkGroups.find(g => g.bookmarkIds.includes(id))?.id
    })).toBe('default')
  } finally {
    await app.close()
  }
})

test('the bookmark editor can save after a peer imports a sparse backup', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await second.waitForFunction(() => window.store.autoSyncReady)
    await first.evaluate(() => window.store.importAll({
      fileContent: JSON.stringify({ quickCommands: [{ name: 'replacement' }] })
    }))
    await second.waitForFunction(() =>
      window.store.quickCommands[0]?.name === 'replacement' && !window.store.bookmarks.length && !window.et.profileBusy())
    await second.evaluate(() => window.store.onNewSsh())
    await second.locator('#ssh-form_host').fill('sparse.example')
    await second.locator('#ssh-form_username').fill('tester')
    await second.locator('#ssh-form .bf-actions button:has(.anticon-save)').click()
    await second.waitForFunction(() => window.store.bookmarks.some(b => b.host === 'sparse.example'))
    await second.evaluate(() => window.store.hideSettingModal())
    for (const page of [second, first]) {
      await expect.poll(() => page.evaluate(() => {
        const { bookmarks, bookmarkGroups } = window.store
        const id = bookmarks.find(b => b.host === 'sparse.example')?.id
        return bookmarkGroups.filter(g => g.bookmarkIds.includes(id)).map(g => g.id)
      })).toEqual(['default'])
    }
  } finally {
    await app.close()
  }
})

test('the bookmark editor restores the default folder after a peer removes every folder', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await second.waitForFunction(() => window.store.autoSyncReady)
    await first.evaluate(() => {
      window.store.setItems('bookmarks', [])
      window.store.setItems('bookmarkGroups', [])
    })
    await second.waitForFunction(() => !window.store.bookmarkGroups.length)
    await second.evaluate(() => window.store.onNewSsh())
    await second.locator('#ssh-form_host').fill('recovered.example')
    await second.locator('#ssh-form_username').fill('tester')
    const save = await second.evaluate(() => window.translate('saveAndCreateNew'))
    await second.locator('#ssh-form .bf-actions').getByText(save, { exact: true }).click()
    await expect(second.locator('#ssh-form_host')).toHaveValue('')
    await second.evaluate(() => window.store.hideSettingModal())
    for (const page of [second, first]) {
      await expect.poll(() => page.evaluate(() => {
        const { bookmarks, bookmarkGroups } = window.store
        const id = bookmarks.find(item => item.host === 'recovered.example')?.id
        return bookmarkGroups.filter(group => group.bookmarkIds.includes(id)).map(group => group.id)
      })).toEqual(['default'])
    }
  } finally {
    await app.close()
  }
})

test('saving history after a peer clears every folder restores the default folder', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await second.waitForFunction(() => window.store.autoSyncReady)
    await second.evaluate(() => {
      const { store } = window
      store.history = [{ id: 'recent', tab: { host: 'restored.example', type: 'ssh' } }]
      store.setOpenedSideBar('bookmarks')
      store.handleSidebarPanelTab('history')
    })
    await second.locator('.sidebar-panel-history .item-list-unit .list-item-bookmark').first().dispatchEvent('click')
    const modal = second.locator('.bookmark-from-history-modal')
    await expect(modal).toBeVisible()
    // Reproduce a legacy sparse profile without passing through import repair.
    await first.evaluate(() => {
      window.store.setItems('bookmarks', [])
      window.store.setItems('bookmarkGroups', [])
    })
    await second.waitForFunction(() => !window.store.bookmarkGroups.length)
    await second.locator('.custom-modal-footer-buttons .ant-btn-primary').click()
    await expect(modal).toBeHidden()
    const id = await second.evaluate(() => window.store.bookmarks.find(b => b.host === 'restored.example').id)
    for (const page of [first, second]) {
      await page.evaluate(() => {
        const { store } = window
        store.pinned = true
        store.setOpenedSideBar('bookmarks')
        store.handleSidebarPanelTab('bookmarks')
      })
      await expect(page.locator(`.sidebar-panel-bookmarks .tree-item[data-item-id="${id}"]`)).toBeVisible()
      expect(await page.evaluate(() => window.store.bookmarkGroups.find(g => g.id === 'default').bookmarkIds)).toEqual([id])
    }
  } finally {
    await app.close()
  }
})

test('a stale workspace rename preserves the latest tabs and layout until an explicit overwrite', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    const id = await first.evaluate(() => window.store.saveWorkspace('Shared').id)
    await second.waitForFunction(id => window.store.workspaces.some(w => w.id === id), id)
    const workspace = page => page.evaluate(id => {
      const { name, layout, tabsByBatch } = window.store.workspaces.find(w => w.id === id)
      return [name, layout, Object.values(tabsByBatch).flat().map(tab => tab.srcId)]
    }, id)
    await second.evaluate(() => { window.store.workspaceSaveModalVisible = true })
    const modal = second.locator('.custom-modal-content')
    await modal.locator('input[value=overwrite]').check()
    await modal.locator('.ant-select').click()
    await second.locator('.ant-select-dropdown').getByText('Shared', { exact: true }).click()
    await first.evaluate(async id => {
      window.store.setLayout('c2')
      window.store.addTab({ type: 'local', srcId: 'peer' }, undefined, 1)
      window.store.saveWorkspace('Shared', id)
      await window.et.waitForProfileSaves()
    }, id)
    await second.evaluate(id => window.store.editItem(id, { name: 'Renamed' }, 'workspaces'), id)
    await expect.poll(() => workspace(first)).toEqual(['Renamed', 'c2', ['peer']])
    // The second window still has the original layout and tabs. Overwrite
    // must save them even though neither differs from its local snapshot.
    await modal.locator('.ant-btn-primary').click()
    for (const page of [first, second]) {
      await expect.poll(() => workspace(page)).toEqual(['Renamed', 'c1', []])
    }
  } finally {
    await app.close()
  }
})

test('two profile forms can save independent new profiles from the same list', async () => {
  const app = await electron.launch(appOptions)
  try {
    const pages = await twoWindows(app)
    const names = ['Personal', 'Work']
    for (const [index, page] of pages.entries()) {
      const heading = await page.evaluate(() => {
        window.store.openSetting()
        return window.translate('profiles')
      })
      await page.getByRole('tab', { name: heading, exact: true }).click()
      await page.locator('.setting-tabs-profile input#name').fill(names[index])
    }
    for (const [index, page] of pages.entries()) {
      await expect(page.locator('.setting-tabs-profile .form-wrap > p')).toHaveText('ID: PROFILE' + (index || ''))
      await expect(page.locator('.setting-tabs-profile input#name')).toHaveValue(names[index])
      await page.locator('.setting-tabs-profile button[type=submit]').click()
      await page.waitForFunction(name => window.store.profiles.some(p => p.name === name), names[index])
    }
    for (const page of pages) await page.evaluate(() => window.store.hideSettingModal())
    for (const page of pages) {
      await expect.poll(() => page.evaluate(() =>
        Object.fromEntries(window.store.profiles.map(p => [p.id, p.name]))
      )).toEqual({ PROFILE: names[0], PROFILE1: names[1] })
    }
  } finally {
    await app.close()
  }
})

test('settings refresh preserves an open sync form and catches up after close', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await second.evaluate(() => {
      window.store.openSettingSync()
      window.store.syncType = 'webdav'
    })
    const url = second.locator('#sync-input-webdav-server-url')
    await url.fill('https://draft.example')
    await first.evaluate(() => window.store.setConfig({
      syncSetting: { webdavServerUrl: 'https://saved.example', githubGistId: 'first', githubSyncPassword: 'first-only' }
    }))
    await second.waitForFunction(() => window.et.profileBusy())
    await expect(url).toHaveValue('https://draft.example')
    await second.evaluate(() => window.store.updateSyncSetting({ githubGistId: 'second', githubSyncPassword: '' }))
    await second.evaluate(() => window.store.hideSettingModal())
    for (const page of [first, second]) {
      await expect.poll(() => page.evaluate(() => {
        const { webdavServerUrl, githubGistId, githubSyncPassword } = window.store.config.syncSetting
        return [webdavServerUrl, githubGistId, githubSyncPassword]
      })).toEqual(['https://saved.example', 'second', undefined])
    }
  } finally {
    await app.close()
  }
})

test('an AI editor opened inside the bookmark form retains its draft until it closes', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await first.evaluate(() => window.store.saveAIConfig({ id: 'draft', nameAI: 'Incomplete', modelAI: '' }))
    await second.waitForFunction(() => window.store.activeAIConfig?.id === 'draft')
    await second.evaluate(() => window.store.onNewSshAI())
    await second.locator('.ai-bookmark-form textarea').fill('Development server')
    const submit = await second.evaluate(() => window.translate('submit'))
    await second.locator('.ai-bookmark-form').getByRole('button', { name: submit }).click()
    const name = second.locator('.ai-config-modal #nameAI')
    await expect(name).toHaveValue('Incomplete')
    await name.fill('Unsaved')
    await first.evaluate(() => window.store.editItem('draft', { nameAI: 'Updated' }, 'aiConfigs'))
    await second.waitForFunction(() => window.et.profileBusy(), null, { timeout: 5000 })
    await expect(name).toHaveValue('Unsaved')
    await second.keyboard.press('Escape')
    await expect.poll(() => second.evaluate(() => window.store.activeAIConfig.nameAI)).toBe('Updated')
  } finally {
    await app.close()
  }
})

test('a later password save keeps the host displayed in the editor', async () => {
  const app = await electron.launch(appOptions)
  try {
    const [first, second] = await twoWindows(app)
    await first.evaluate(() => window.store.addItem({
      id: 'account', title: 'original account', type: 'ssh', host: 'first.example', password: 'old'
    }, 'bookmarks'))
    await second.waitForFunction(() => window.store.bookmarksMap.has('account'))
    const labels = await second.evaluate(() => {
      window.store.openSetting()
      window.store.setSettingItem({ id: 'setting-passwords' })
      return { password: window.translate('password'), save: window.translate('save') }
    })
    await second.locator('.preferences-row').filter({ hasText: 'original account' })
      .getByRole('button', { name: new RegExp(labels.password, 'i') }).click()
    const editor = second.getByRole('dialog')
    await editor.getByLabel(labels.password, { exact: true }).fill('draft')
    await first.evaluate(() => window.store.editItem('account', { host: 'second.example' }, 'bookmarks'))
    await second.waitForFunction(() => window.et.profileBusy(), null, { timeout: 5000 })
    await editor.getByRole('button', { name: labels.save, exact: true }).click()
    await second.evaluate(() => window.store.hideSettingModal())
    for (const page of [first, second]) {
      await expect.poll(() => page.evaluate(() => window.store.bookmarksMap.get('account')))
        .toMatchObject({ host: 'first.example', password: 'draft' })
    }
  } finally {
    await app.close()
  }
})

test('auto-sync runs once per interval or bookmark save and queues edits during upload', async () => {
  const app = await electron.launch(appOptions)
  try {
    const pages = await twoWindows(app)
    for (const page of pages) {
      await page.evaluate(() => {
        window.store.autoSyncReady = true
        window.syncCount = 0
        window.store.uploadSettingAll = async () => { window.syncCount++ }
      })
    }
    await pages[0].evaluate(() => window.store.setConfig({
      syncSetting: { autoSync: true, autoSyncInterval: 5, autoSyncDirection: 'upload' }
    }))
    for (const page of pages) {
      await page.waitForFunction(() => window.store.config.syncSetting.autoSync && !window.et.profileBusy())
    }
    const skipped = await pages[0].evaluate(async () => {
      window.watchbookmarks.stop()
      const started = await window.store.runAutoSync(5)
      window.watchbookmarks.start()
      return started
    })
    expect(skipped).toBe(false)
    const runs = await Promise.all(pages.map(page => page.evaluate(() => window.store.runAutoSync(5))))
    expect(runs.filter(Boolean)).toHaveLength(1)
    const counts = await Promise.all(pages.map(page => page.evaluate(() => window.syncCount)))
    expect(counts.sort()).toEqual([0, 1])

    const first = pages[0]
    await first.evaluate(() => window.store.setConfig({
      syncSetting: { autoSync: true, autoSyncInterval: 0, autoSyncDirection: 'upload' }
    }))
    await first.waitForFunction(() => !window.et.profileBusy())
    await first.evaluate(() => {
      const { store } = window
      window.uploads = []
      store.uploadSettingAll = async () => {
        window.onSyncAll = true
        window.uploads.push(store.bookmarksMap.get('new').title)
        if (window.uploads.length === 1) await new Promise(resolve => { window.finishUpload = resolve })
        window.onSyncAll = false
      }
      store.addItem({ id: 'new', title: 'first', type: 'local' }, 'bookmarks')
      store.bookmarkGroups[0].bookmarkIds.push('new')
    })
    await first.waitForFunction(() => window.finishUpload)
    const waiting = await first.evaluate(async () => (await navigator.locks.query()).pending)
    expect(waiting.filter(lock => lock.name === 'electerm-auto-sync')).toHaveLength(0)
    await first.evaluate(() => window.store.editItem('new', { title: 'next' }, 'bookmarks'))
    await first.waitForFunction(() => !window.et.profileBusy())
    await first.evaluate(() => window.finishUpload())
    await expect.poll(() => first.evaluate(() => window.uploads)).toEqual(['first', 'next'])
  } finally {
    await app.close()
  }
})

test('closing a locked destination leaves the original terminal open', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await ready(first)
    const id = await first.evaluate(() => window.store.activeTabId)
    expect(id).toBeTruthy()
    await first.evaluate(async () => {
      window.store.setConfig({ confirmBeforeExit: true })
      await window.et.flushConfig()
    })
    await first.evaluate(() => window.pre.runGlobalAsync('setPassword', 'handoff-test'))
    const opened = app.waitForEvent('window')
    const move = first.evaluate(id => window.store.moveTabToNewWindow(id), id)
    const target = await opened
    await expect(target.locator('.login-wrap input')).toBeVisible()
    expect(await first.evaluate(() => window.store.activeTabId)).toBe(id)
    // A login screen cannot display the main view's exit confirmation.
    // Exercise Electron's native close event instead of destroying the page.
    try {
      const win = await app.browserWindow(target)
      await win.evaluate(win => win.close())
      await expect.poll(() => target.isClosed()).toBe(true)
    } finally {
      await first.evaluate(async () => {
        window.store.setConfig({ confirmBeforeExit: false })
        await window.et.flushConfig()
      })
    }
    expect(await move).toBe(false)
    expect(await first.evaluate(() => window.store.activeTabId)).toBe(id)

    // A normal launch sent to a locked document waits for login instead
    // of disappearing before the main view has installed its listener.
    await first.reload()
    const password = first.locator('.login-wrap input')
    await expect(password).toBeVisible()
    await app.evaluate(({ app }) => {
      const progs = { argv: [], options: { tp: 'local', title: 'while-locked' } }
      app.emit('second-instance', {}, ['electerm'], process.cwd(), { progs })
    })
    await password.fill('handoff-test')
    await password.press('Enter')
    await expect.poll(() => first.evaluate(() => window.store.tabs.filter(tab => tab.title === 'while-locked').length)).toBe(1)
  } finally {
    await app.close()
  }
})
