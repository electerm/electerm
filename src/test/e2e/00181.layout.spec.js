const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const log = require('./common/log')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { describe } = it
it.setTimeout(100000)

describe('layouts', function () {
  it('should create new tabs properly in different layouts', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)
    const splitMapDesc = {
      c1: 'single',
      c2: 'twoColumns',
      c3: 'threeColumns',
      r2: 'twoRows',
      r3: 'threeRows',
      c2x2: 'grid2x2',
      c1r2: 'twoRowsRight',
      r1c2: 'twoColumnsBottom'
    }

    const splitConfig = {
      c1: {
        children: 1,
        handle: 0
      },
      c2: {
        children: 2,
        handle: 1
      },
      c3: {
        children: 3,
        handle: 2
      },
      r2: {
        children: 2,
        handle: 1
      },
      r3: {
        children: 3,
        handle: 2
      },
      c2x2: {
        children: 4,
        handle: 3
      },
      c1r2: {
        children: 3,
        handle: 2
      },
      r1c2: {
        children: 3,
        handle: 2
      }
    }

    // Test helper function
    async function testLayout (layoutType, expectedTabCount) {
      const desc = splitMapDesc[layoutType]
      log(`Testing ${desc} layout`)
      await client.evaluate((layoutType) => {
        window.store.setLayout(layoutType)
      }, layoutType)
      await delay(1000)
      const layoutAfterCount = await client.evaluate(() => {
        return document.querySelectorAll('.layout-item').length
      })
      expect(layoutAfterCount).equal(expectedTabCount)
      const icon = client.locator('.tabs .layout-dd-icon')
      await expect(icon).toHaveCount(1)
      const menu = await icon.boundingBox()
      const strip = await client.locator('.layout-item.v1 .tabs-inner').boundingBox()
      expect(menu.x + menu.width).toBeLessThanOrEqual(strip.x)
      expect(menu.y).equal(strip.y)
    }

    // Test each layout type
    const layouts = Object.keys(splitMapDesc).reverse()
    for (const layout of layouts) {
      await testLayout(layout, splitConfig[layout].children)
    }
    let dd = await client.countElem('.ant-dropdown')
    expect(dd).equal(0)
    await client.click('.tabs .layout-dd-icon')
    await delay(500)
    dd = await client.countElem('.ant-dropdown')
    expect(dd).equal(1)

    await electronApp.close().catch(console.log)
  })

  it('keeps the layout menu clickable beside overflow controls in a narrow split', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
      await page.setViewportSize({ width: 760, height: 768 })
      await page.evaluate(() => {
        const { store } = window
        store.setLayout('c3')
        store.rightPanelTab = 'info'
        store.rightPanelVisible = true
        store.setRightSidePanelWidth(500)
        store.setRightPanelPinned(true)
      })
      const bar = page.locator('.layout-item.v1 .tabs')
      await page.waitForSelector('.right-side-panel-pinned')
      await bar.locator('.session-list-trigger').waitFor()
      await bar.locator('.layout-dd-icon').click({ timeout: 5000 })
      await expect(page.locator('.layout-workspace-dropdown')).toBeVisible()

      // A single pane shares its bar with the custom Linux window buttons.
      await page.locator('.layout-menu-item').first().click()
      await expect(page.locator('.layout-item')).toHaveCount(1)
      await page.setViewportSize({ width: 700, height: 768 })
      await page.waitForFunction(() => window.store.width === 700)
      await bar.locator('.layout-dd-icon').click({ timeout: 5000 })
      await expect(page.locator('.layout-workspace-dropdown')).toBeVisible()
    } finally {
      await app.close()
    }
  })
})
