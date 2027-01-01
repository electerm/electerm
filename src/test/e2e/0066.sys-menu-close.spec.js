/**
 * The system menu (logo popover, top left) must dismiss itself once an entry
 * has run. It used to stay open forever: the popover was uncontrolled, the
 * `onClick` on the trigger pointed at a method that did not exist, and nothing
 * closed it after an action, so the open popover swallowed the next click.
 *
 * No SSH host needed — every entry checked here is local.
 */

const { _electron: electron, test, expect } = require('@playwright/test')
const appOptions = require('./common/app-options')
const e = require('./common/lang')

test.setTimeout(120000)

const MENU = '.context-menu-inner'
const TRIGGER = '.menu-control'

test('system menu dismisses itself after an entry runs', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store && !window.store.initLoadingData)
    const menu = page.locator(MENU).first()
    const trigger = page.locator(TRIGGER).first()

    // the trigger toggles the popover both ways
    await trigger.click()
    await menu.waitFor({ state: 'visible', timeout: 10000 })
    const panel = page.locator('.system-menu-panel').filter({ has: menu })
    for (const height of [800, 400]) {
      await page.setViewportSize({ width: 1000, height })
      await expect.poll(async () => {
        const iconBox = await trigger.boundingBox()
        const panelBox = await panel.boundingBox()
        return Math.abs(panelBox.y - iconBox.y)
      }).toBeLessThanOrEqual(1)
      await expect(panel).toBeInViewport({ ratio: 1 })
    }
    await page.setViewportSize({ width: 1000, height: 800 })
    await trigger.click()
    await menu.waitFor({ state: 'hidden', timeout: 10000 })

    // a plain entry: run the action and dismiss
    await trigger.click()
    await menu.waitFor({ state: 'visible', timeout: 10000 })
    await page
      .locator(`.context-item:not(.with-sub-menu):has-text("${e('settings')}")`)
      .first()
      .click()
    await menu.waitFor({ state: 'hidden', timeout: 10000 })
    const settings = page.locator('.setting-wrap')
    await expect(settings).toBeVisible()
    await settings.locator('.close-setting-wrap:visible').first().click()
    await expect(settings).toBeHidden()

    await trigger.click()
    await menu.waitFor({ state: 'visible', timeout: 10000 })
    const layoutItem = page
      .locator(`.context-item.with-sub-menu:has-text("${e('layout')}")`)
      .first()
    await layoutItem.hover()
    const leaf = page.locator('.sub-context-menu-item:visible').first()
    await leaf.waitFor({ state: 'visible', timeout: 10000 })
    await expect(page.locator('.sub-context-menu-item:visible')).toHaveCount(8)
    await leaf.click()
    await menu.waitFor({ state: 'hidden', timeout: 10000 })

    // The About panel and its detail tabs are loaded on demand.
    await trigger.click()
    await menu.locator('.context-item').filter({ hasText: e('about') }).first().click()
    await expect(menu).toBeHidden()
    const about = page.locator('.info-modal')
    await expect(about.locator('.info-hero')).toBeVisible()
    for (const label of ['dependencies', 'env']) {
      await about.getByRole('tab', { name: e(label), exact: true }).click()
      await expect(about.locator('.info-details:visible dt').first()).toBeVisible()
    }
  } finally {
    await app.close().catch(() => {})
  }
})
