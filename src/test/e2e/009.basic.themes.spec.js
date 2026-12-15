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
const { seedIsolatedData } = require('./common/isolated-data')
const e = require('./common/lang')
const extendClient = require('./common/client-extend')

describe('terminal themes', function () {
  it('combines tags and search with favorites that survive a restart', async function () {
    let app
    async function openThemes () {
      app = await electron.launch(appOptions)
      const client = await app.firstWindow()
      await client.click('.btns .anticon-picture')
      const panel = client.locator('.setting-tabs-terminal-themes')
      const filter = panel.locator('.ant-input-prefix .theme-filter')
      await filter.waitFor()
      return { client, panel, filter }
    }

    try {
      const { client, panel, filter } = await openThemes()
      const search = panel.locator('.item-list input.ant-input')
      const rows = panel.locator('.theme-item:has(.theme-favorite)')
      await panel.locator('.ant-pagination-next').click()
      await filter.click()
      const options = client.locator('.theme-filter-options:visible')
      await expect(options.locator('[data-theme-tag="high-contrast"]')).toHaveText(e('highContrast'))
      await expect(options.locator('.theme-filter-group').first().locator('button')).toHaveText([
        'Networking', 'Linux', 'Development'
      ])
      await options.locator('[data-theme-tag="networking"]').click()
      await expect(rows).toHaveCount(5)
      await options.locator('[data-theme-tag="light"]').click()
      await expect(rows).toHaveText(['Piatto Light'])
      await options.locator('[data-theme-tag="dark"]').click()
      await expect(rows).toHaveCount(4)
      await search.click()
      await search.fill('ir_Black')
      await expect(rows).toHaveText(['IR_Black'])
      const before = await client.evaluate(() => [window.store.config.theme, window.store.settingItem.id])
      const favorite = rows.locator('.list-item-actions .theme-favorite')
      const apply = rows.locator('.list-item-actions .anticon-check-circle')
      await expect(favorite).toBeHidden()
      await expect(apply).toBeHidden()
      await rows.hover()
      await expect(apply).toBeVisible()
      await favorite.click()
      await expect(favorite).toHaveAttribute('aria-pressed', 'true')
      await search.hover()
      await expect(favorite).toBeHidden()
      await expect(apply).toBeHidden()
      await client.evaluate(() => { window.store.isTouchDevice = true })
      await expect(favorite).toBeVisible()
      await expect(apply).toBeVisible()
      const after = await client.evaluate(() => [window.store.config.theme, window.store.settingItem.id])
      expect(after).equal(before)
      await panel.getByRole('tab', { name: e('favorites') }).click()
      await expect(rows).toHaveText(['IR_Black'])
      await expect(search).toHaveValue('ir_Black')
      await expect(filter).toHaveText('2')
      await filter.click()
      await options.locator('[data-theme-tag="linux"]').click()
      await expect(rows).toHaveCount(0)
      await options.locator('.theme-filter-header button').click()
      await expect(rows).toHaveText(['IR_Black'])
      await app.close()
      app = null
      // Restore the test profile's multi-instance flag before relaunching.
      seedIsolatedData(appOptions.env.DATA_PATH)

      const reopened = await openThemes()
      await reopened.panel.getByRole('tab', { name: e('favorites') }).click()
      const saved = reopened.panel.locator('.theme-item:has(.theme-favorite)')
      await expect(saved).toHaveText(['IR_Black'])
      await saved.hover()
      await saved.locator('.theme-favorite').click()
      await expect(saved).toHaveCount(0)
      await expect(reopened.panel.locator('.ant-empty')).toBeVisible()
      await reopened.panel.getByRole('tab', { name: e('list') }).click()
      await expect(saved).toHaveCount(10)
    } finally {
      await app?.close()
    }
  })

  it('all buttons open proper terminal themes tab', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)

    log('button:edit')
    await client.click('.btns .anticon-picture')
    await delay(500)
    const sel = '.setting-wrap .ant-tabs-nav-list .ant-tabs-tab-active'
    await client.hasElem(sel)
    await delay(500)
    const text = await client.getText(sel)
    expect(text).equal(e('uiThemes'))

    const v = await client.getValue('.setting-wrap #terminal-theme-form_themeName')
    const tx = await client.getText('.setting-wrap .item-list-unit.active')
    const txd = await client.getText('.setting-wrap .item-list-unit.current')
    expect(v).equal(e('newTheme'))
    expect(tx).equal(e('newTheme'))
    expect(txd).equal(e('default'))

    // create theme
    log('create theme')
    const themePrev = await client.evaluate(() => {
      return window.store.terminalThemes.length
    })
    const themeIterm = await client.evaluate(() => {
      return window.store.itermThemes.length
    })
    await client.click('.setting-wrap .ant-btn-primary:visible')

    const themeNow = await client.evaluate(() => {
      return window.store.terminalThemes.length
    })
    await delay(1000)
    expect(themeNow).equal(themePrev + 1)
    expect(themeIterm > 10).equal(true)

    // a built-in theme cannot be edited, but it must still be applicable from
    // the form: its fields are disabled and "apply" replaces "save and apply"
    log('apply default theme from form')
    await client.click(
      `.setting-wrap .item-list-unit .elli:text-is("${e('default')}")`
    )
    await delay(500)
    const nameDisabled = await client
      .locator('.setting-wrap #terminal-theme-form_themeName')
      .isDisabled()
    expect(nameDisabled).equal(true)
    const applyBtn = client
      .locator('.setting-wrap .ant-btn-primary:visible')
      .nth(0)
    expect(await applyBtn.innerText()).equal(e('apply'))
    await applyBtn.click()
    await delay(500)
    const appliedTheme = await client.evaluate(() => {
      return window.store.config.theme
    })
    expect(appliedTheme).equal('default')

    // an editable theme gets the same apply button; there the primary action
    // is still "save and apply" further down
    log('apply user theme from form')
    const userThemeId = await client.evaluate(() => {
      const all = window.store.terminalThemes
      return all[all.length - 1].id
    })
    // the "+ new theme" placeholder carries the same label but has no id (so
    // nothing to apply), pick the row that is an actual theme
    await client.evaluate(name => {
      const rows = [...document.querySelectorAll('.setting-wrap .item-list-unit')]
      const row = rows.find(d => (
        !d.querySelector('.anticon-plus') && d.innerText.trim() === name
      ))
      row.click()
    }, e('newTheme'))
    await delay(500)
    const userApply = client
      .locator('.setting-wrap #terminal-theme-form button')
      .filter({ hasText: new RegExp(`^${e('apply')}$`) })
      .nth(0)
    await userApply.waitFor({ state: 'visible', timeout: 5000 })
    await userApply.click()
    await delay(500)
    const userApplied = await client.evaluate(() => {
      return window.store.config.theme
    })
    expect(userApplied).equal(userThemeId)
    await electronApp.close().catch(console.log)
  })
})
