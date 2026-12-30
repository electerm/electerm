const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const delay = require('./common/wait')
const log = require('./common/log')
const { expect } = require('./common/expect')
const appOptions = require('./common/app-options')
const e = require('./common/lang')
const extendClient = require('./common/client-extend')

describe('bookmark groups', function () {
  it('keeps bookmark counts in sync in the sidebar and Add menu until the last tab closes', async function () {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      // The one-time startup repair rewrites group memberships and rebuilds
      // both trees. Finish it before measuring a tab-only change.
      await page.waitForFunction(() => window.watchbookmarks && window.store.autoSyncReady)
      // Keep the Add button in the tab row when more tabs open. Moving it
      // into the overflow toolbar would unmount the dropdown under test.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 950))
      const size = 1000
      const sessions = await page.evaluate(size => {
        const store = window.store
        const ids = Array.from({ length: size }, (_, i) => 'local-' + i)
        store.setItems('bookmarks', ids.map(id => ({
          id, title: 'Local', type: 'local', color: '#4488ff'
        })))
        store.setItems('bookmarkGroups', [
          { id: 'default', title: 'Default', bookmarkIds: ids }
        ])
        store.expandedKeys = ['default']
        store.pinned = true
        store.setOpenedSideBar('bookmarks')
        return window.translate('sessions')
      }, size)

      const sidebar = page.locator('.sidebar-panel-bookmarks')
      const row = sidebar.locator('.tree-list-row').filter({
        has: page.locator('.tree-item[data-item-id="local-0"]')
      })
      const badges = sidebar.locator('.bookmark-session-count')
      await expect(row).toBeVisible()
      await expect(badges).toHaveCount(0)
      await row.locator('.elli').click()
      await expect(row.locator('.bookmark-session-count')).toHaveText('1')
      await expect(row.locator('.tab-title-tag')).toBeVisible()

      // Enter directly over the badge. Revealing the row actions must not
      // move the badge out from under the pointer.
      await page.mouse.move(1, 1)
      const box = await badges.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await expect(row.locator('.edit-icon')).toBeVisible()
      await expect(sidebar.locator('.bookmark-session-count:hover')).toHaveText('1')

      await page.locator('.tabs-add-btn:visible').first().click()
      const menu = page.locator('.add-menu-list')
      const menuBadges = menu.locator('.bookmark-session-count')
      await expect(menuBadges).toHaveText(['1'])
      await menu.locator('.tree-item[data-item-id="local-0"] .elli').click()
      await expect(menuBadges).toHaveText(['2'])
      await expect(badges).toHaveText(['2'])
      await expect(badges).toHaveAttribute('title', sessions + ': 2')
      await expect(menuBadges).toHaveAttribute('title', sessions + ': 2')
      // Count lookups rather than elapsed time. Rebuilding either expanded
      // tree to change one count would visit every bookmark.
      await page.evaluate(() => {
        window.bookmarkLookups = 0
        window.store.bookmarksMap.get = function (id) {
          window.bookmarkLookups++
          return Map.prototype.get.call(this, id)
        }
        window.store.duplicateTab(window.store.activeTabId)
      })
      await expect(menuBadges).toHaveText(['3'])
      await expect(badges).toHaveText(['3'])
      expect(await page.evaluate(() => window.bookmarkLookups)).toBeLessThan(size)
      await page.evaluate(() => window.store.removeTabs({ id: window.store.activeTabId }))
      await expect(badges).toHaveText(['2'])
      await expect(menuBadges).toHaveText(['2'])
      await page.evaluate(() => window.store.removeTabs({ srcId: 'local-0' }))
      await expect(badges).toHaveCount(0)
      await expect(menu).toBeVisible()
      await expect(menuBadges).toHaveCount(0)
    } finally {
      await app.close()
    }
  })

  it('matches the group drop indicator to the resulting order and parent', async function () {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.watchbookmarkGroups && !window.store.initLoadingData)
      await page.evaluate(() => {
        const store = window.store
        store.setItems('bookmarkGroups', ['default', 'A', 'B#1', 'X', 'C'].map(id => ({
          id, title: id, bookmarkIds: [], bookmarkGroupIds: id === 'B#1' ? ['X'] : []
        })))
        store.expandedKeys = ['B#1']
        store.pinned = true
        store.setOpenedSideBar('bookmarks')
      })

      const groups = page.locator('.sidebar-panel-bookmarks .tree-item.is-category')
      const row = id => page.locator(`.sidebar-panel-bookmarks .tree-item[data-item-id="${id}"]`)
      await expect(groups).toHaveText(['default', 'A', 'B#1', 'X', 'C'])

      // Use one DataTransfer per drag and hit the exact same point for
      // dragover and drop, independent of native mouse timing on CI.
      async function dropOnB (fraction, indicator) {
        const dataTransfer = await page.evaluateHandle(() => new window.DataTransfer())
        const target = row('B#1')
        const { y, height } = await target.boundingBox()
        const event = { dataTransfer, clientY: y + height * fraction }
        await row('C').dispatchEvent('dragstart', { dataTransfer })
        await target.dispatchEvent('dragover', event)
        await expect(target).toHaveClass(new RegExp('dnd-' + indicator))
        if (indicator === 'after') {
          const lineBottom = await target.evaluate(el => {
            const group = el.closest('.tree-list-row-group')
            const style = window.getComputedStyle(group, '::after')
            return group.getBoundingClientRect().bottom - parseFloat(style.bottom)
          })
          const child = await row('X').boundingBox()
          expect(lineBottom).toBeCloseTo(child.y + child.height, 0)
        }
        await target.dispatchEvent('drop', event)
        await expect(target).not.toHaveClass(/dnd-/)
        await dataTransfer.dispose()
      }

      await dropOnB(0.5, 'inside')
      await expect(row('C')).toHaveAttribute('data-parent-id', '#B#1')
      await dropOnB(0.1, 'before')
      await expect(row('C')).toHaveAttribute('data-parent-id', '')
      await expect(groups).toHaveText(['default', 'A', 'C', 'B#1', 'X'])
      await dropOnB(0.9, 'after')
      await expect(groups).toHaveText(['default', 'A', 'B#1', 'X', 'C'])
      await expect(row('C')).toHaveAttribute('data-parent-id', '')
    } finally {
      await app.close()
    }
  })

  it('opens all bookmarks only after selecting the action from the group menu', async function () {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.watchbookmarks && !window.store.initLoadingData)
      const openAllLabel = await page.evaluate(() => {
        const store = window.store
        store.setItems('bookmarks', [{ id: 'local-test', title: 'Local', type: 'local' }])
        store.setItems('bookmarkGroups', [
          { id: 'default', title: 'Default', bookmarkIds: [] },
          { id: 'test-group', title: 'Test group', bookmarkIds: ['local-test'] }
        ])
        window.openedGroups = []
        store.openAllBookmarkInCategory = group => window.openedGroups.push(group.id)
        store.pinned = true
        store.setOpenedSideBar('bookmarks')
        return window.translate('openAll')
      })

      const group = page.locator('.sidebar-panel-bookmarks .tree-list-row-group')
        .filter({ has: page.locator('[data-item-id="test-group"]') })
      const openAll = page.getByRole('menuitem', { name: openAllLabel })
      await group.hover()
      await expect(group.locator('.tree-item-op-wrap .anticon-folder-open')).toHaveCount(0)
      await expect(openAll).toBeHidden()
      await group.getByRole('button', { name: e('menu') }).click()
      await expect(openAll).toBeVisible()
      expect(await page.evaluate(() => window.openedGroups)).toEqual([])
      await openAll.click()
      await expect(openAll).toBeHidden()
      expect(await page.evaluate(() => window.openedGroups)).toEqual(['test-group'])
    } finally {
      await app.close()
    }
  })

  it('all buttons open proper bookmark tab', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)

    log('button:edit')
    await client.newConnection()
    await delay(2500)
    const sel = '.setting-wrap .ant-tabs-nav-list .ant-tabs-tab-active'
    await client.hasElem(sel)
    const text = await client.getText(sel)
    expect(text).equal(e('bookmarks'))

    log('click add category button')
    await client.click('.setting-wrap .anticon-folder.with-plus')

    const id = 'u567'
    await client.setValue('.setting-wrap .item-list-wrap input.ant-input', id)

    log('save it')
    const bookmarkGroupsCountPrev = await client.evaluate(() => {
      return window.store.bookmarkGroups.length
    })
    await delay(200)
    await client.click('.setting-wrap .ant-input-suffix .anticon-check')
    await delay(1200)
    const bookmarkGroupsCount = await client.evaluate(() => {
      return window.store.bookmarkGroups.length
    })
    expect(bookmarkGroupsCountPrev + 1).equal(bookmarkGroupsCount)
    await client.evaluate(() => {
      return window.store.setBookmarkGroups(
        window.store.bookmarkGroups.filter(d => d !== 'u567')
      )
    })
    await electronApp.close().catch(console.log)
  })
})
