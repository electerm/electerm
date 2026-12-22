const { _electron: electron, test, expect } = require('@playwright/test')
const appOptions = require('./common/app-options')

test('bookmark modes, favorites and nested appearance', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(6000)
    page.on('pageerror', err => console.log(err.message))
    await page.waitForFunction(() => window.watchbookmarkGroups && !window.store.initLoadingData)
    await page.setViewportSize({ width: 1370, height: 875 })
    await page.evaluate(() => {
      const s = window.store
      s.setItems('bookmarks', ['Gateway', 'Orders', 'Analytics', 'Build'].map((title, i) => ({
        title, id: 'bm' + i, type: 'ssh', username: 'ops', host: '10.12.0.' + (11 + i), port: 22, color: ['#58aaff', '#35bf99', '#ab82fb', '#ffae58'][i]
      })))
      s.setItems('bookmarkGroups', [
        { id: 'default', title: 'Default', bookmarkIds: [] },
        { id: 'prod', title: 'Production', bookmarkIds: ['bm0'], bookmarkGroupIds: ['services'], color: '#ed7575' },
        { id: 'services', title: 'Services', bookmarkIds: ['bm1', 'bm2'], color: '#60aaff' },
        { id: 'dev', title: 'Development', bookmarkIds: ['bm3'], color: '#55ccaa' }
      ])
      s.expandedKeys = ['default', 'prod', 'services', 'dev']
      s.pinned = true
      s.leftSidePanelWidth = 320
      s.setOpenedSideBar('bookmarks')
      s.openBookmarks = ids => { window.openedIds = ids }
    })
    const side = page.locator('.sidebar-panel-bookmarks')
    const manage = page.locator('.setting-wrap .bm-edit')
    const row = (scope, id) => scope.locator('.tree-item[data-item-id="' + id + '"]')
    const star = side.locator('.tree-list-row').filter({ has: page.locator('.tree-item[data-item-id="bm1"]') }).locator('.bm-star')
    await star.click()
    await side.locator('[data-filter="favorites"]').click()
    await expect(side.locator('.tree-item:not(.is-category)')).toHaveCount(1)
    await side.locator('[data-filter="all"]').click()
    await row(side, 'bm1').click()
    await expect.poll(() => page.evaluate(() => window.openedIds)).toEqual(['bm1'])
    await side.locator('.bm-manage').click()
    await row(manage, 'bm2').click()
    await expect.poll(() => page.evaluate(() => window.store.settingItem.id)).toBe('bm2')
    await expect.poll(() => page.evaluate(() => window.openedIds)).toEqual(['bm1'])
    const parent = manage.locator('.tree-list-row-group').filter({ has: page.locator('[data-item-id="prod"]') })
    await parent.locator('.anticon-folder-add').click()
    const modal = page.locator('.bm-dialog')
    await modal.locator('#bm-name').fill('Storage')
    await modal.locator('.bm-icons button[title="database"]').click()
    await modal.locator('.bm-colors button').nth(2).click()
    await expect(modal.locator('.bm-preview')).toContainText('Production')
    await modal.locator('.ant-btn-primary').click()
    await expect(manage.getByText('Storage', { exact: true })).toBeVisible()
    const saved = await page.evaluate(() => {
      const groups = window.store.bookmarkGroups
      const item = groups.find(g => g.title === 'Storage')
      return [item.color, item.icon, groups.find(g => g.id === 'prod').bookmarkGroupIds.includes(item.id)]
    })
    expect(saved).toEqual(['#ab94ff', expect.stringContaining('database'), true])
    const storage = manage.locator('.tree-list-row-group').filter({ hasText: 'Storage' })
    await storage.hover()
    await storage.locator('.edit-icon').click()
    await expect(modal.locator('#bm-name')).toHaveValue('Storage')
    await expect(modal.locator('.bm-colors [aria-pressed=true]')).toHaveAttribute('title', '#ab94ff')
    await expect(modal.locator('.bm-icons [aria-pressed=true]')).toHaveAttribute('title', 'database')
    await modal.locator('.appearance-heading [aria-expanded]').click()
    await modal.locator('.icon-picker-search input').fill('redis')
    await modal.locator('.icon-picker-item').first().click()
    await expect(modal.locator('.icon-picker')).toBeHidden()
    await modal.locator('.ant-modal-footer .ant-btn-primary').click()
    await expect(storage.locator('.bm-group-symbol img')).toHaveAttribute('src', /redis/)
    const source = manage.locator('.tree-list-row').filter({ has: page.locator('.tree-item[data-item-id="bm2"]') })
    await source.hover()
    await source.locator('.anticon-right-square').click()
    const move = page.locator('.bm-move')
    const submit = move.locator('.ant-modal-footer .ant-btn-primary')
    await expect(move.locator('.bm-preview')).toContainText('Production / Services')
    await expect(submit).toBeDisabled()
    await move.locator('input').fill('not-present')
    await expect(move.locator('.move-empty')).toBeVisible()
    await move.locator('input').fill('Production Storage')
    await move.getByText('Storage', { exact: true }).click()
    await expect(move.locator('.move-target')).toContainText('Production / Storage')
    await submit.click()
    await expect(move).toBeHidden()
    await expect.poll(() => page.evaluate(() => window.store.bookmarkGroups.filter(g => g.bookmarkIds?.includes('bm2')).map(g => g.title))).toEqual(['Storage'])
    await manage.locator('.bm-connect').click()
    await expect(manage).toBeHidden()
    await side.locator('.bm-density').click()
    await expect(side.locator('.bm-compact')).toBeVisible()
    await side.locator('.tree-sort-wrap input').fill('Production ops')
    await expect(side.locator('.tree-item:not(.is-category)')).toHaveCount(3)
  } finally {
    await app.close()
  }
})
