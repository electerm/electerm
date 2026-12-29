const { _electron: electron } = require('@playwright/test')
const {
  test: it, expect: playwrightExpect
} = require('@playwright/test')
const { describe } = it
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { userConfigId } = require('../../app/common/constants')
const defaultUserName = require('../../app/common/default-user-name')
it.setTimeout(100000)
const delay = require('./common/wait')
const log = require('./common/log')
const { expect } = require('./common/expect')
const appOptions = require('./common/app-options')
const { seedIsolatedData } = require('./common/isolated-data')
const e = require('./common/lang')
const extendClient = require('./common/client-extend')

async function openThemeSettings (page) {
  await page.locator('.sidebar-bar .anticon-setting').click()
  await page.locator('.setting-tabs').getByRole('tab', { name: e('uiThemes'), exact: true }).click()
}

describe('terminal themes', function () {
  it('keeps the saved light background from the loading page through React startup', () => checkLightStartup('defaultLight'))

  it('keeps a file-imported RGB background on restart', async () => {
    // File imports through the picker preserve CSS colors in the saved row.
    const { defaultThemeLight } = await import('../../client/common/theme-defaults.js')
    const theme = defaultThemeLight()
    theme.uiThemeConfig.main = theme.themeConfig.background = 'rgb(237, 237, 237)'
    const db = new DatabaseSync(join(appOptions.env.DATA_PATH, 'users', defaultUserName, 'electerm.db'))
    try {
      db.exec('CREATE TABLE terminalThemes (_id TEXT PRIMARY KEY, data TEXT)')
      db.prepare('INSERT INTO terminalThemes VALUES (?, ?)').run('imported', JSON.stringify({
        name: 'Imported', uiThemeConfig: theme.uiThemeConfig, themeConfig: theme.themeConfig
      }))
    } finally {
      db.close()
    }
    await checkLightStartup('imported')
  })

  async function checkLightStartup (theme) {
    const db = new DatabaseSync(join(appOptions.env.DATA_PATH, 'users', defaultUserName, 'electerm_data.db'))
    try {
      db.prepare('INSERT INTO data (_id, data) VALUES (?, ?)').run(userConfigId, JSON.stringify({
        theme, allowMultiInstance: true, initDefaultTabOnStart: false
      }))
    } finally {
      db.close()
    }

    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      expect(await page.evaluate(() => window.store.getActiveTheme().id)).equal(theme)
      expect(await page.evaluate(() => window.et.startupTheme.main)).equal('#ededed')
      expect(await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase()
      )).equal('#ededed')

      // Reload with the observer installed before any page script runs. Sample
      // the loading page and every theme write, even between animation frames.
      await page.addInitScript(() => {
        window.backgrounds = []
        document.addEventListener('readystatechange', () => {
          if (document.readyState !== 'interactive') return
          const loading = document.getElementById('content-loading')
          window.loadingBackground = window.getComputedStyle(loading).backgroundColor
          const handoff = new window.MutationObserver(() => {
            if (loading.isConnected) return
            window.loadedAtHandoff = !!document.querySelector('#container > .loaded')
            handoff.disconnect()
          })
          handoff.observe(document.body, { childList: true })
          const record = () => window.backgrounds.push(window.getComputedStyle(document.body).backgroundColor)
          record()
          const observer = new window.MutationObserver(record)
          observer.observe(document.getElementById('theme-css'), { childList: true })
          // The inline palette and stylesheet now change in the same commit.
          new window.MutationObserver(record).observe(document.documentElement, { attributeFilter: ['style'] })
        })
      })
      await page.reload()
      await page.waitForFunction(() => window.store?.configLoaded &&
        !document.documentElement.style.getPropertyValue('--main') && window.backgrounds.length >= 3)
      await playwrightExpect(page.locator('#content-loading')).toHaveCount(0)
      expect(await page.evaluate(() => window.loadedAtHandoff)).equal(true)
      expect(await page.evaluate(() => window.loadingBackground)).equal('rgb(237, 237, 237)')
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(237, 237, 237)')
      expect(await page.evaluate(() => [...new Set(window.backgrounds)])).equal(['rgb(237, 237, 237)'])
      await page.evaluate(() => window.store.setTheme('default'))
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 18, 20)')
    } finally {
      await app.close()
    }
  }

  it('browses hot themes on demand and keeps an applied copy offline', async function () {
    let app = await electron.launch(appOptions)
    try {
      const client = await app.firstWindow()
      const theme = {
        id: 'ocean',
        name: 'Deep Ocean with a long community theme name',
        likeCount: 42,
        uiThemeConfig: { main: 'rgb(18, 52, 86)', primary: '#000000ff', extra: 'ignored' },
        themeConfig: { foreground: '#abcdef', background: '#000000' }
      }
      let requests = 0
      await client.route('https://theme.electerm.org/api/themes/hot', route => {
        requests++
        if (requests === 1) return route.abort()
        return route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: {
            themes: [
              theme,
              { ...theme, id: 'sky', name: 'Sky' },
              { ...theme, id: 'alpha', uiThemeConfig: { main: '#00000080' } },
              { ...theme, id: 'bad', uiThemeConfig: { main: 'invalid' } }
            ]
          }
        })
      })
      await openThemeSettings(client)
      const panel = client.locator('.setting-tabs-terminal-themes')
      const tab = panel.getByRole('tab', { name: e('online') })
      await tab.waitFor()
      expect(requests).equal(0)
      const before = await client.evaluate(() => window.store.terminalThemes.length)
      await tab.click()
      await panel.getByRole('button', { name: e('retry') }).click()
      const rows = panel.locator('.online-theme')
      await expect(rows).toHaveCount(2)
      const opened = await client.evaluateHandle(() => {
        const urls = []
        window.pre.openExternal = url => urls.push(url)
        return urls
      })
      await rows.getByRole('link', { name: /Sky/ }).click()
      expect(await opened.jsonValue()).equal(['https://theme.electerm.org/theme/sky'])
      await expect(panel.locator('.online-theme.active')).toHaveCount(0)
      await panel.locator('.theme-tabs input.ant-input').fill('ocean')
      await expect(rows).toHaveCount(1)
      await expect(rows.getByRole('link')).toHaveAttribute('href', 'https://theme.electerm.org/theme/ocean')
      await expect(rows.locator('.theme-swatch')).toHaveCount(7)
      await expect(rows.locator('.theme-favorite')).toHaveCount(0)
      await rows.locator('.list-item-title').click()
      await expect(panel.locator('.theme-editor-head h2')).toHaveText(theme.name)
      await expect(panel.locator('.theme-terminal-sample .theme-sample-tag')).toHaveText(e('preview'))
      await expect(panel.locator('.theme-terminal-sample')).toHaveCSS('background-color', 'rgb(18, 52, 86)')
      await expect(panel.locator('.theme-current')).toHaveText(e('default'))
      expect(await client.evaluate(() => window.store.terminalThemes.length)).equal(before)

      const original = await client.evaluate(() => window.store.getUiThemeConfig().main)
      const preview = rows.locator('.theme-preview')
      const popup = client.locator('.ant-tooltip:visible')
      await rows.hover()
      await expect(preview).toBeVisible()
      await preview.click()
      await playwrightExpect.poll(() => client.evaluate(() => window.store.getUiThemeConfig().main)).toBe('#123456')
      await expect(panel.locator('.theme-current')).toHaveText(e('default'))
      await popup.getByRole('button', { name: e('cancel') }).click()
      await playwrightExpect.poll(() => client.evaluate(() => window.store.getUiThemeConfig().main)).toBe(original)
      expect(await client.evaluate(() => window.store.terminalThemes.length)).equal(before)
      await rows.hover()
      await expect(preview).toBeVisible()
      await preview.click()
      await popup.getByRole('button', { name: e('apply') }).click()
      await expect(panel.locator('.online-theme.current')).toHaveCount(1)
      await expect(panel.locator('.theme-current')).toHaveText(theme.name)
      // Saving the local copy unchanged must not detach it from the gallery.
      await panel.locator('.theme-current').click()
      await panel.getByRole('tab', { name: e('editWithTextEditor') }).click()
      await panel.getByRole('button', { name: e('save'), exact: true }).click()
      await expect(client.locator('.message-item.success .message-content')).toHaveText(e('saved'))
      await expect(panel.locator('.online-theme.current')).toHaveCount(1)
      expect(await client.evaluate(() => window.store.getUiThemeConfig().primary)).equal('#000000')
      await rows.hover()
      await expect(preview).toBeVisible()
      await preview.click()
      await popup.getByRole('button', { name: e('apply') }).click()
      await panel.locator('.theme-create').click()
      await expect(panel.locator('#terminal-theme-form_themeName')).toHaveValue(e('newTheme'))
      await expect(rows).toHaveCount(1)
      await panel.locator('.theme-current').click()
      await expect(panel.locator('#terminal-theme-form_themeName')).toHaveValue(theme.name)
      await expect(panel.locator('.theme-tabs input.ant-input')).toHaveValue('ocean')
      const saved = await client.evaluate(() => {
        const { store } = window
        const item = store.terminalThemes.find(t => t.id === store.config.theme)
        return { count: store.terminalThemes.length, name: item.name, extra: item.uiThemeConfig.extra }
      })
      expect(saved).equal({ count: before + 1, name: theme.name, extra: undefined })
      await panel.getByRole('tab', { name: e('list') }).click()
      const current = panel.locator('.theme-item.current')
      await expect(current.locator('.elli')).toHaveText(theme.name)
      await expect(current.locator('.theme-swatch')).toHaveCount(7)
      await current.locator('.list-item-title').click()
      await expect(panel.locator('#terminal-theme-form_themeName')).toBeEnabled()
      // The config watcher debounces writes, so wait for the saved selection.
      await playwrightExpect.poll(() => client.evaluate(async () => {
        const config = await window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' })
        return config?.theme === window.store.config.theme
      })).toBe(true)
      await app.close()
      seedIsolatedData(appOptions.env.DATA_PATH)
      app = await electron.launch(appOptions)
      const reopened = await app.firstWindow()
      await openThemeSettings(reopened)
      expect(await reopened.evaluate(() => window.et.startupTheme.main)).equal('#123456')
      await expect(reopened.locator('.theme-current')).toHaveText(theme.name)
      const nameInput = reopened.locator('#terminal-theme-form_themeName')
      await expect(nameInput).toHaveValue(e('newTheme'))
      await expect(nameInput).toBeEnabled()
      await reopened.locator('.theme-current').click()
      await expect(nameInput).toHaveValue(theme.name)
      expect(await reopened.evaluate(() => {
        const { themeConfig, uiThemeConfig } = window.store.getEffectiveTheme()
        return [uiThemeConfig.main, themeConfig.foreground]
      })).equal(['#123456', '#abcdef'])
    } finally {
      await app.close()
    }
  })

  it('updates the preview and editor when a published palette changes under the same ID', async function () {
    const app = await electron.launch(appOptions)
    try {
      const client = await app.firstWindow()
      let main = '#123456'
      await client.route('https://theme.electerm.org/api/themes/hot', route => route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: {
          themes: [{
            id: 'sky',
            name: 'Sky',
            uiThemeConfig: { main },
            themeConfig: { foreground: '#abcdef' }
          }]
        }
      }))
      await openThemeSettings(client)
      const panel = client.locator('.setting-tabs-terminal-themes')
      const online = panel.getByRole('tab', { name: e('online') })
      const row = panel.locator('.online-theme .list-item-title')
      const sample = panel.locator('.theme-terminal-sample')
      await online.click()
      await row.click()
      await expect(sample).toHaveCSS('background-color', 'rgb(18, 52, 86)')
      await panel.getByRole('tab', { name: e('list') }).click()
      main = '#654321'
      await online.click()
      await expect(row).toBeVisible()
      await expect(sample).toHaveCSS('background-color', 'rgb(101, 67, 33)')
      await panel.getByRole('tab', { name: e('editWithTextEditor') }).click()
      await expect(panel.locator('textarea')).toHaveValue(/main=#654321/)
    } finally {
      await app.close()
    }
  })

  it('keeps an invalid text draft intact until it can be opened in the picker', async function () {
    const app = await electron.launch(appOptions)
    try {
      const client = await app.firstWindow()
      await openThemeSettings(client)
      const panel = client.locator('.setting-tabs-terminal-themes')
      const textTab = panel.getByRole('tab', { name: e('editWithTextEditor') })
      const picker = panel.getByRole('tab', { name: e('editWithColorPicker') })
      await textTab.click()
      const text = panel.locator('textarea')
      const draft = (await text.inputValue()).replace(/^main=.+$/m, 'main=#234567').replace(/^primary=.+$/m, 'primary=#12')
      await text.fill(draft)
      await picker.click()
      await expect(panel.locator('.ant-form-item-explain-error')).toBeVisible()
      await expect(text).toHaveValue(draft)
      await text.fill(draft.replace('primary=#12', 'primary=#123'))
      await picker.click()
      await expect(panel.locator('.theme-edit-slot')).toHaveCount(33)
      await expect(panel.locator('.theme-terminal-sample')).toHaveCSS('background-color', 'rgb(35, 69, 103)')

      // An existing incomplete theme can still be inspected in both editors.
      await client.evaluate(() => {
        const { store } = window
        const [legacy] = store.fixThemes([{ id: 'legacy', name: 'Legacy', uiThemeConfig: { main: '#123456' } }])
        store.addTheme(legacy)
      })
      await panel.locator('.theme-item').getByText('Legacy', { exact: true }).click()
      await textTab.click()
      await expect(text).toHaveValue('main=#123456')
      await picker.click()
      await expect(panel.locator('.theme-edit-slot')).toHaveCount(1)
    } finally {
      await app.close()
    }
  })

  it('combines tags and search with favorites that survive a restart', async function () {
    let app
    async function openThemes () {
      app = await electron.launch(appOptions)
      const client = await app.firstWindow()
      await openThemeSettings(client)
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
      await expect(rows.locator('.elli')).toHaveText(['Piatto Light'])
      await options.locator('[data-theme-tag="dark"]').click()
      await expect(rows).toHaveCount(4)
      await search.click()
      await search.fill('ir_Black')
      await expect(rows.locator('.elli')).toHaveText(['IR_Black'])
      const before = await client.evaluate(() => [window.store.config.theme, window.store.settingItem.id])
      const favorite = rows.locator('.list-item-actions .theme-favorite')
      const preview = rows.locator('.theme-preview')
      const popup = client.locator('.ant-tooltip:visible')
      await expect(rows.locator('.theme-swatch')).toHaveCount(7)
      await expect(favorite).toBeHidden()
      await expect(preview).toBeHidden()
      await rows.hover()
      await expect(preview).toBeVisible()
      await preview.click()
      expect(await client.evaluate(() => window.store.getBaseTheme().id)).equal('iterm#IR_Black')
      await popup.getByRole('button', { name: e('cancel') }).click()
      expect(await client.evaluate(() => window.store.getBaseTheme().id)).equal(before[0])
      await rows.hover()
      await favorite.click()
      await expect(favorite).toHaveAttribute('aria-pressed', 'true')
      await search.hover()
      await expect(favorite).toBeHidden()
      await expect(preview).toBeHidden()
      await client.evaluate(() => { window.store.isTouchDevice = true })
      await expect(favorite).toBeVisible()
      await expect(preview).toBeVisible()
      const after = await client.evaluate(() => [window.store.config.theme, window.store.settingItem.id])
      expect(after).equal(before)
      await panel.getByRole('tab', { name: e('favorites') }).click()
      await expect(rows.locator('.elli')).toHaveText(['IR_Black'])
      await expect(rows.locator('.theme-swatch')).toHaveCount(7)
      await rows.hover()
      await expect(preview).toBeVisible()
      await preview.click()
      await popup.getByRole('button', { name: e('apply') }).click()
      expect(await client.evaluate(() => window.store.config.theme)).equal('iterm#IR_Black')
      await expect(search).toHaveValue('ir_Black')
      await expect(filter).toHaveText('2')
      await filter.click()
      await options.locator('[data-theme-tag="linux"]').click()
      await expect(rows).toHaveCount(0)
      await expect(panel.locator('.theme-current')).toHaveText('IR_Black')
      await expect(panel.locator('.theme-create')).toBeVisible()
      await options.locator('.theme-filter-header button').click()
      await expect(rows.locator('.elli')).toHaveText(['IR_Black'])
      await app.close()
      app = null
      // Restore the test profile's multi-instance flag before relaunching.
      seedIsolatedData(appOptions.env.DATA_PATH)

      const reopened = await openThemes()
      await reopened.panel.getByRole('tab', { name: e('favorites') }).click()
      const saved = reopened.panel.locator('.theme-item:has(.theme-favorite)')
      await expect(saved.locator('.elli')).toHaveText(['IR_Black'])
      await expect(reopened.panel.locator('.theme-item:has(.anticon-plus)')).toHaveCount(0)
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

  it('opens a new theme form from the sidebar and Settings and applies saved themes', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)

    log('open themes')
    await client.evaluate(() => window.store.setConfig({ leftSideBarIcons: ['terminalThemes'] }))
    await client.click('.btns .anticon-picture')
    await delay(500)
    const sel = '.setting-wrap .ant-tabs-nav-list .ant-tabs-tab-active'
    await client.hasElem(sel)
    await delay(500)
    const text = await client.getText(sel)
    expect(text).equal(e('uiThemes'))

    const panel = client.locator('.setting-tabs-terminal-themes')
    const nameInput = panel.locator('#terminal-theme-form_themeName')
    await expect(nameInput).toHaveValue(e('newTheme'))
    await expect(nameInput).toBeEnabled()
    await expect(panel.locator('.theme-current')).toHaveText(e('default'))
    await expect(panel.locator('.theme-tabs .theme-create')).toHaveCount(0)
    await expect(panel.locator('.theme-item')).toHaveCount(10)
    await expect(panel.locator('.theme-edit-slot')).toHaveCount(33)
    await panel.locator('.theme-current').click()
    await expect(panel.locator('.theme-editor-head h2')).toHaveText(e('default'))
    const tabs = client.locator('.setting-tabs')
    await tabs.getByRole('tab', { name: e('setting'), exact: true }).click()
    await tabs.getByRole('tab', { name: e('uiThemes'), exact: true }).click()
    await expect(nameInput).toHaveValue(e('newTheme'))
    await expect(nameInput).toBeEnabled()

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
    await expect(panel.locator('.theme-editor-head h2')).toHaveText(e('default'))
    await expect(panel.locator('#terminal-theme-form_themeName')).toHaveCount(0)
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
    await client.locator('.setting-wrap .theme-item:has(.theme-preview)')
      .getByText(e('newTheme'), { exact: true }).first().click()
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
