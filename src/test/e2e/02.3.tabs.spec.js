const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const delay = require('./common/wait')
const { expect } = require('./common/expect')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const log = require('./common/log')

describe('tabs', function () {
  it('keeps detached store callbacks and computed tab titles live', async () => {
    const vvFile = join(appOptions.env.HOME, 'console.vv')
    writeFileSync(vvFile, '[virt-viewer]\ntype=spice\nhost=127.0.0.1\nport=5930\n')
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded && window.store.currentTab)
      const result = await page.evaluate(async vvFile => {
        const store = window.store
        const { getTabs, updateTab, addTabFromCommandLine, ipcOpenTab, onError } = store
        const id = store.currentTab.id
        updateTab(id, { title: 'Store test' })
        const titles = store.tabTitles
        const sameTabs = getTabs() === store.tabs

        // Exercise the IPC callback and lazy parser without starting a connection.
        try {
          const tab = await new Promise((resolve, reject) => {
            store.ipcOpenTab = resolve
            store.onError = reject
            addTabFromCommandLine(null, { vvFile })
          })
          return { sameTabs, titles, type: tab.type, title: tab.title }
        } finally {
          store.ipcOpenTab = ipcOpenTab
          store.onError = onError
        }
      }, vvFile)
      expect(result).toEqual({ sameTabs: true, titles: 'Store test', type: 'spice', title: 'console.vv' })
    } finally {
      await app.close()
    }
  })

  it('applies the selected double-click action to the clicked tab', async () => {
    const app = await electron.launch({ ...appOptions, env: { ...appOptions.env, LC_ALL: 'en_US.UTF-8' } })
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
      const tabs = page.locator('.v1 .tabs .tab')
      const first = tabs.first().locator('div.tab-title')
      await first.dblclick()
      await expect(tabs).toHaveCount(2)
      const firstId = await tabs.first().getAttribute('data-id')

      async function selectAction (current, label) {
        await page.evaluate(() => window.store.openSetting())
        const row = page.locator('[data-setting="tabDoubleClickAction"]')
        await expect(row.locator('label')).toHaveText('Double-click tab action')
        await expect(row).toContainText(current)
        await row.locator('#setting-tabDoubleClickAction').click()
        await page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).click()
        await page.evaluate(() => window.store.hideSettingModal())
      }

      await selectAction('Duplicate', 'Turn off')
      await first.dblclick()
      await expect(tabs).toHaveCount(2)
      await expect(tabs.first()).toHaveClass(/\bactive\b/)
      await selectAction('Turn off', 'Close')
      await tabs.last().locator('div.tab-title').dblclick()
      await expect(tabs).toHaveCount(1)
      await expect(tabs.first()).toHaveAttribute('data-id', firstId)
    } finally {
      await app.close()
    }
  })

  it('double click to duplicate tab button works', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(4500)
    const tabsLenBefore = await client.countElem('.tabs .tab')
    const wrapsBefore = await client.countElem('.sessions > div')
    log('double click tab')
    await client.doubleClick('.tab')
    await delay(1500)
    const tabs0 = await client.countElem('.tabs .tab')
    expect(tabs0).equal(tabsLenBefore + 1)
    const wraps = await client.countElem('.sessions > div')
    expect(wraps).equal(wrapsBefore + 1)
    await delay(500)
    log('click add tab icon')
    await client.click('.tabs .tabs-add-btn')
    await delay(500)
    await client.click('.add-menu-wrap .context-item:has-text("New tab")')
    await client.click('.tabs .tabs-add-btn')
    const tabs1 = await client.countElem('.tabs .tab')
    expect(tabs1).equal(tabsLenBefore + 2)
    await electronApp.close().catch(console.log)
  })
})
