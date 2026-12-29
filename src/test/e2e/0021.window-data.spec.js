const { _electron: electron, test, expect } = require('@playwright/test')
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

test('two windows merge concurrent settings and bookmark edits without echoing stale records', async () => {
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
    // Hold a watcher just as a chunked import does. A peer edit must wait
    // for the local commit, then rebase without reverting the other field.
    await second.evaluate(() => window.watchbookmarks.stop())
    await first.evaluate(() => window.store.editItem('probe-0', { title: 'first' }, 'bookmarks'))
    const saved = () => first.evaluate(() => window.pre.runGlobalAsync('dbAction', 'bookmarks', 'findOne', { _id: 'probe-0' }))
    await expect.poll(saved).toMatchObject({ title: 'first' })
    await second.evaluate(() => {
      window.store.editItem('probe-0', { color: 'blue' }, 'bookmarks')
      window.watchbookmarks.start()
    })
    await expect.poll(saved).toMatchObject({ title: 'first', color: 'blue' })
    for (const page of pages) {
      await expect.poll(() => page.evaluate(() => window.store.bookmarksMap.get('probe-0')))
        .toMatchObject({ title: 'first', color: 'blue' })
    }
    // Both editors change the same field. The losing editor must see the
    // committed value, even if its own watcher has already published a diff.
    await second.evaluate(() => window.watchbookmarks.stop())
    await first.evaluate(() => window.store.editItem('probe-0', { title: 'winner' }, 'bookmarks'))
    await expect.poll(saved).toMatchObject({ title: 'winner' })
    await second.evaluate(() => {
      window.store.editItem('probe-0', { title: 'late' }, 'bookmarks')
      window.watchbookmarks.start()
    })
    await expect.poll(() => second.evaluate(() => window.store.bookmarksMap.get('probe-0').title)).toBe('winner')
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
      store.setConfig({ restoreSessionOnStart: true })
    })
    await pages[1].waitForFunction(() => window.store.config.restoreSessionOnStart && window.store.bookmarksMap.has('two'))
    for (const [i, page] of pages.entries()) {
      await page.evaluate(id => {
        window.store.removeTabs(() => true)
        window.store.onSelectBookmark(id)
        window.store.expandedKeys = [id]
      }, i ? 'two' : 'one')
    }
    await app.close()
    app = await electron.launch(appOptions)
    await expect.poll(() => app.windows().length).toBe(2)
    const restored = app.windows()
    await Promise.all(restored.map(ready))
    const tabs = page => page.evaluate(() => window.store.tabs.map(tab => tab.srcId))
    expect((await Promise.all(restored.map(tabs))).sort()).toEqual([['one'], ['two']])
    for (const page of restored) {
      expect(await page.evaluate(() => window.store.expandedKeys)).toEqual(await tabs(page))
    }
    const remaining = await tabs(restored[1])
    const closed = restored[0].waitForEvent('close')
    await restored[0].evaluate(() => { window.pre.runGlobalAsync('closeApp') })
    await closed
    await app.close()
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await ready(page)
    expect(await tabs(page)).toEqual(remaining)
    expect(app.windows()).toHaveLength(1)
  } finally {
    await app.close()
  }
})

test('one periodic auto-sync runs per profile across two windows', async () => {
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
    await Promise.all(pages.map(page => page.evaluate(() => window.store.runAutoSync(5))))
    const counts = await Promise.all(pages.map(page => page.evaluate(() => window.syncCount)))
    expect(counts.sort()).toEqual([0, 1])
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
    await first.evaluate(() => window.pre.runGlobalAsync('setPassword', 'handoff-test'))
    const opened = app.waitForEvent('window')
    const move = first.evaluate(id => window.store.moveTabToNewWindow(id), id)
    const target = await opened
    await expect(target.locator('.login-wrap input')).toBeVisible()
    expect(await first.evaluate(() => window.store.activeTabId)).toBe(id)
    await target.close()
    expect(await move).toBe(false)
    expect(await first.evaluate(() => window.store.activeTabId)).toBe(id)
  } finally {
    await app.close()
  }
})
