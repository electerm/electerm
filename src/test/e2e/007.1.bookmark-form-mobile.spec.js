const { _electron: electron, test, expect } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const extendClient = require('./common/client-extend')

test('bookmark form fits a phone and keeps the active tab and draft on resize', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => window.store?.configLoaded === true)
    await page.setViewportSize({ width: 1280, height: 850 })
    extendClient(page, app)
    await page.newConnection()

    const form = page.locator('.bookmark-form-wrap')
    const host = form.locator('#ssh-form_host')
    await host.fill('127.0.0.1')
    const [tunnel, auth, type, web] = await page.evaluate(() =>
      ['sshTunnel', 'auth', 'type', 'web'].map(key => window.translate(key)))
    await form.getByRole('tab', { name: tunnel, exact: true }).click()

    await page.setViewportSize({ width: 320, height: 700 })
    const picker = form.locator('.bf-tab-picker button')
    await expect(picker).toHaveText(tunnel)
    const overflow = await form.evaluate(node => {
      const parts = node.querySelectorAll('.bf-card, .bf-actions')
      return [node, ...parts].filter(part => part.scrollWidth > part.clientWidth + 1)
        .map(part => part.className)
    })
    expect(overflow).toEqual([])

    await picker.click()
    await page.getByRole('menuitem', { name: auth, exact: true }).click()
    await expect(host).toHaveValue('127.0.0.1')

    await page.setViewportSize({ width: 568, height: 375 })
    const submit = form.locator('.bf-actions button[type=submit]')
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport({ ratio: 1 })

    await page.setViewportSize({ width: 320, height: 700 })
    const header = form.locator('.bf-header')
    await expect(header).toContainText('Ssh/Sftp')
    await header.getByRole('combobox', { name: type }).click()
    await page.getByRole('option', { name: web, exact: true }).click()
    await expect(form.locator('#web-form_url')).toBeVisible()
    await expect(header).toContainText(web)

    await page.setViewportSize({ width: 1280, height: 850 })
    await expect(header.getByRole('radio', { name: web, exact: true })).toBeChecked()
  } finally {
    await app.close()
  }
})
