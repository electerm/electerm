const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('searches bookmark titles and edits the full password group', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    const labels = await page.evaluate(() => {
      const { store, translate } = window
      const titles = ['North', 'South', 'West', ...Array.from({ length: 12 }, (_, i) => 'Lab ' + i)]
      store.addItems(titles.map((title, i) => ({
        id: 'password-test-' + i,
        title,
        type: 'ssh',
        password: i < 3 ? 'shared-secret' : 'secret-' + i
      })), 'bookmarks')
      store.openSetting()
      return { password: translate('password'), save: translate('save'), cancel: translate('cancel') }
    })
    await page.locator('.preferences-nav').getByText(labels.password, { exact: true }).click()
    const panel = page.locator('.preferences')
    const search = panel.getByRole('textbox')
    const rows = panel.locator('.preferences-row')
    const dialog = page.getByRole('dialog')
    await expect(rows).toHaveCount(10)
    await panel.locator('.ant-pagination-item-2').click()
    await expect(rows).toHaveCount(3)
    await search.fill('shared-secret')
    await expect(panel.locator('.ant-empty')).toBeVisible()
    await expect(search).toBeFocused()
    await search.fill('  wEsT  ')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('West')
    await expect(rows).not.toContainText('shared-secret')
    const edit = rows.getByRole('button', { name: new RegExp(labels.password, 'i') })
    await edit.click()
    await expect(dialog.getByRole('listitem')).toHaveText(['North', 'South', 'West'])
    await dialog.getByLabel(labels.password, { exact: true }).fill('discard')
    await dialog.getByRole('button', { name: labels.cancel, exact: true }).click()
    await edit.click()
    const password = dialog.getByLabel(labels.password, { exact: true })
    await expect(password).toHaveValue('shared-secret')
    await password.fill('secret-3')
    await dialog.getByRole('button', { name: labels.save, exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(rows.locator('.password-summary')).toContainText('4')
    await search.clear()
    await expect(rows).toHaveCount(10)
    await expect(panel.locator('.ant-pagination-item-active')).toHaveText('1')
  } finally {
    await app.close()
  }
})

test('discards a password group draft when bookmark sync changes its membership', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    const labels = await page.evaluate(() => {
      const { store, translate } = window
      store.addItems(['North', 'South', 'West'].map(title => ({
        id: 'password-sync-' + title,
        title,
        type: 'ssh',
        password: title === 'West' ? 'fixture-separate' : 'fixture-shared'
      })), 'bookmarks')
      store.openSetting()
      return { password: translate('password'), save: translate('save') }
    })
    await page.locator('.preferences-nav').getByText(labels.password, { exact: true }).click()
    const edit = page.locator('.preferences-row').filter({ hasText: 'North' })
      .getByRole('button', { name: new RegExp(labels.password, 'i') })
    const dialog = page.getByRole('dialog')
    const password = dialog.getByLabel(labels.password, { exact: true })
    await edit.click()
    await expect(dialog.getByRole('listitem')).toHaveText(['North', 'South'])
    await password.fill('fixture-stale')
    await expect(dialog.getByRole('button', { name: labels.save, exact: true })).toBeEnabled()

    // Replace the bookmarks as sync does and submit in the same renderer turn.
    await page.evaluate(() => {
      const { store } = window
      store.setItems('bookmarks', store.bookmarks.map(bookmark =>
        bookmark.id === 'password-sync-West' ? { ...bookmark, password: 'fixture-shared' } : bookmark))
      document.querySelector('.ant-modal-footer button.ant-btn-primary').click()
    })
    await expect(dialog).toBeHidden()
    const saved = () => page.evaluate(() => window.store.bookmarks
      .filter(({ id }) => id.startsWith('password-sync-'))
      .map(({ password }) => password))
    expect(await saved()).toEqual(['fixture-shared', 'fixture-shared', 'fixture-shared'])

    await edit.click()
    await expect(dialog.getByRole('listitem')).toHaveText(['North', 'South', 'West'])
    await expect(password).toHaveValue('fixture-shared')
    await password.fill('fixture-discard')
    // If a whole group disappears, its draft must not reappear later.
    await page.evaluate(() => {
      const { store } = window
      store.setItems('bookmarks', store.bookmarks.map(bookmark =>
        bookmark.id.startsWith('password-sync-') ? { ...bookmark, password: 'fixture-rotated' } : bookmark))
    })
    await expect(dialog).toBeHidden()
    await page.evaluate(() => {
      const { store } = window
      store.setItems('bookmarks', store.bookmarks.map(bookmark =>
        bookmark.id === 'password-sync-North' ? { ...bookmark, password: 'fixture-shared' } : bookmark))
    })
    await expect(dialog).toBeHidden()

    await edit.click()
    await expect(password).toHaveValue('fixture-shared')
    await expect(dialog.getByRole('listitem')).toHaveText(['North'])
    await password.fill('fixture-reviewed')
    await dialog.getByRole('button', { name: labels.save, exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await saved()).toEqual(['fixture-reviewed', 'fixture-rotated', 'fixture-rotated'])
  } finally {
    await app.close()
  }
})
