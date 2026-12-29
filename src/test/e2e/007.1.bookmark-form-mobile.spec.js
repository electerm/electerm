const { _electron: electron, test, expect } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const extendClient = require('./common/client-extend')

test('bookmark form fits a phone and keeps the active tab and draft on resize', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => window.store?.configLoaded === true)
    await page.setViewportSize({ width: 320, height: 700 })
    extendClient(page, app)
    await page.newConnection()

    const form = page.locator('.bookmark-form-wrap')
    const host = form.locator('#ssh-form_host')
    const [tunnel, auth, advanced, type, local, telnet, serial, web] = await page.evaluate(() =>
      ['sshTunnel', 'auth', 'advanced', 'type', 'local', 'telnet', 'serial', 'web'].map(key => window.translate(key)))
    const tabBar = form.getByRole('tablist')
    const authTab = tabBar.getByRole('tab', { name: auth })
    const advancedTab = tabBar.getByRole('tab', { name: advanced })
    await expect(advancedTab).toBeInViewport({ ratio: 1 })
    // Chromium can report the same edge a fraction of a pixel apart at scaled DPI.
    const gap = await tabBar.evaluate(el =>
      el.getBoundingClientRect().top - el.closest('.bookmark-form-wrap').querySelector('.bf-header').getBoundingClientRect().bottom
    )
    expect(gap).toBeGreaterThanOrEqual(-0.01)
    await expect(host).not.toBeFocused()

    const noContainer = await page.addStyleTag({ content: '.bookmark-form-wrap { container-type: normal !important }' })
    const submit = form.locator('.bf-actions button[type=submit]')
    await expect(form).toHaveCSS('container-type', 'normal')
    await expect(submit).toHaveCSS('grid-column', '1 / -1')
    const hostRow = form.locator('.ant-form-item-row:has(#ssh-form_host)')
    await expect(hostRow).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px$/)
    await noContainer.evaluate(style => style.remove())

    await page.setViewportSize({ width: 1280, height: 850 })
    await host.fill('127.0.0.1')
    const tunnelTab = form.getByRole('tab', { name: tunnel, exact: true })
    await tunnelTab.click()

    await page.setViewportSize({ width: 320, height: 700 })
    await expect(tunnelTab).toHaveAttribute('aria-selected', 'true')
    const tabs = tabBar.getByRole('tab')
    await expect(tabs).toHaveCount(7)
    expect(await tabs.evaluateAll(tabs => {
      const bounds = tabs[0].closest('.ant-tabs-nav-wrap').getBoundingClientRect()
      return tabs.every(tab => {
        const rect = tab.getBoundingClientRect()
        return rect.left >= bounds.left && rect.right <= bounds.right
      })
    })).toBe(true)
    const typeButtons = form.getByRole('radiogroup', { name: type, exact: true })
    await expect(typeButtons.locator('label')).toHaveText([
      'SSH/SFTP', 'Electerm Remote', 'RDP', 'VNC', local, telnet, serial, 'FTP', 'SPICE', web
    ])
    const typeRows = await typeButtons.locator('label').evaluateAll(labels =>
      new Set(labels.map(label => label.getBoundingClientRect().top)).size)
    expect(typeRows).toBeGreaterThan(1)
    const overflow = await form.evaluate(node => {
      const parts = node.querySelectorAll('.bf-card, .bf-actions, .bf-types')
      return [node, ...parts].filter(part => part.scrollWidth > part.clientWidth + 1)
        .map(part => part.className)
    })
    expect(overflow).toEqual([])

    await authTab.focus()
    await authTab.press('ArrowRight')
    await expect(advancedTab).toBeFocused()
    await advancedTab.press('Enter')
    await expect(advancedTab).toHaveAttribute('aria-selected', 'true')
    await authTab.click()
    await expect(host).toHaveValue('127.0.0.1')

    await page.setViewportSize({ width: 568, height: 375 })
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport({ ratio: 1 })

    await page.setViewportSize({ width: 320, height: 700 })
    await expect(typeButtons.getByRole('radio', { name: 'SSH/SFTP' })).toBeChecked()
    await typeButtons.getByText(web, { exact: true }).click()
    await expect(form.locator('#web-form_url')).toBeVisible()
    const webRadio = typeButtons.getByRole('radio', { name: web, exact: true })
    await expect(webRadio).toBeChecked()

    await page.setViewportSize({ width: 1280, height: 850 })
    await expect(typeButtons).toHaveCSS('flex-wrap', 'nowrap')
    await expect(webRadio).toBeChecked()
  } finally {
    await app.close()
  }
})
