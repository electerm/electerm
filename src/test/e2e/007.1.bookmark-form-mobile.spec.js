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
    // All tab labels are available before their editors mount.
    await expect(form.locator('.bf-card')).toHaveCount(1)
    // Chromium can report the same edge a fraction of a pixel apart at scaled DPI.
    const gap = await tabBar.evaluate(el =>
      el.getBoundingClientRect().top - el.closest('.bookmark-form-wrap').querySelector('.bf-header').getBoundingClientRect().bottom
    )
    expect(gap).toBeGreaterThanOrEqual(-0.01)
    await expect(host).not.toBeFocused()

    const noContainer = await page.addStyleTag({ content: '.bookmark-form-wrap { container-type: normal !important }' })
    const actions = form.locator('.bf-actions')
    const submit = actions.locator('button[type=submit]')
    const typeButtons = form.getByRole('radiogroup', { name: type, exact: true })
    await expect(form).toHaveCSS('container-type', 'normal')
    await expect(actions.getByRole('button').first()).toHaveAttribute('type', 'submit')
    await expect(submit).toBeInViewport({ ratio: 1 })
    for (const row of [typeButtons, actions]) {
      await expect(row).toHaveCSS('overflow-x', 'auto')
      const items = row.locator('label, button')
      const rows = await items.evaluateAll(items =>
        new Set(items.map(item => item.getBoundingClientRect().top)).size)
      expect(rows).toBe(1)
      await expect(items.last()).not.toBeInViewport()
      await row.evaluate(el => { el.scrollLeft = el.scrollWidth })
      await expect(items.last()).toBeInViewport({ ratio: 1 })
      await row.evaluate(el => { el.scrollLeft = 0 })
      await expect(items.first()).toBeInViewport({ ratio: 1 })
    }
    const hostRow = form.locator('.ant-form-item-row:has(#ssh-form_host)')
    await expect(hostRow).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px$/)
    await noContainer.evaluate(style => style.remove())

    await page.setViewportSize({ width: 1280, height: 850 })
    await host.fill('127.0.0.1')
    await expect(actions.getByRole('button').last()).toHaveAttribute('type', 'submit')
    const tunnelTab = form.getByRole('tab', { name: tunnel, exact: true })
    await tunnelTab.click()

    await page.setViewportSize({ width: 320, height: 700 })
    await expect(tunnelTab).toHaveAttribute('aria-selected', 'true')
    await expect(actions.getByRole('button').first()).toHaveAttribute('type', 'submit')
    const tabs = tabBar.getByRole('tab')
    await expect(tabs).toHaveCount(7)
    expect(await tabs.evaluateAll(tabs => {
      const bounds = tabs[0].closest('.ant-tabs-nav-wrap').getBoundingClientRect()
      return tabs.every(tab => {
        const rect = tab.getBoundingClientRect()
        return rect.left >= bounds.left && rect.right <= bounds.right
      })
    })).toBe(true)
    await expect(typeButtons.locator('label')).toHaveText([
      'SSH/SFTP', 'Electerm Remote', 'RDP', 'VNC', local, telnet, serial, 'FTP', 'SPICE', web
    ])
    const overflow = await form.evaluate(node => {
      const parts = node.querySelectorAll('.bf-card')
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

test('desktop opens the connection fields first and saves only the selected protocol defaults', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    await page.setViewportSize({ width: 1280, height: 844 })
    await page.waitForFunction(() => window.store.innerWidth === 1280)
    await page.evaluate(() => window.store.onNewSsh())
    const host = page.locator('#ssh-form_host')
    await expect(host).toBeFocused()
    await expect(page.locator('.model-bookmark-tree-wrap')).toBeVisible()
    await expect(page.locator('.bf-card')).toHaveCount(1)
    await expect(page.locator('.bf-tabs [role=tab]')).toHaveCount(7)
    await host.fill('ssh.example')
    const [telnet, save] = await page.evaluate(() => ['telnet', 'save'].map(key => window.translate(key)))
    await page.locator('.bf-types').getByText(telnet, { exact: true }).click()
    const telnetHost = page.locator('#telnet-form_host')
    await expect(telnetHost).toHaveValue('')
    await telnetHost.fill('127.0.0.5')
    await page.locator('.bf-actions').getByText(save, { exact: true }).click()
    const saved = () => page.evaluate(() =>
      window.store.bookmarks.find(item => item.host === '127.0.0.5'))
    await expect.poll(saved).toMatchObject({ port: 23, txLineEnding: '\r', rxLineEnding: 'none' })
    const record = await saved()
    expect(record).not.toHaveProperty('enableSsh')
    expect(record).not.toHaveProperty('authType')
  } finally {
    await app.close()
  }
})

test('mobile panels mount on demand and preserve unvisited fields and drafts', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    await page.evaluate(() => { window.et.isMobileApp = true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => window.store.isMobile)
    await page.evaluate(() => window.store.openSetting())
    const general = page.locator('.preferences-nav button').first()
    await expect(general).toBeVisible()
    await expect(page.locator('.preferences')).toHaveCount(0)
    await general.click()
    await expect(page.locator('.preferences')).toBeVisible()
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(page.locator('.setting-wrap')).toHaveCount(0)

    const host = page.locator('#ssh-form_host')
    const save = page.locator('.bf-actions').getByText(await page.evaluate(() => window.translate('save')), { exact: true })
    await page.evaluate(() => window.store.onNewSsh())
    await host.fill('127.0.0.4')
    await expect(page.locator('#ssh-form_description')).toBeAttached()
    await expect(host).toHaveValue('127.0.0.4')
    await save.click()
    const created = () => page.evaluate(() => window.store.bookmarks.find(item => item.host === '127.0.0.4'))
    await expect.poll(created).toMatchObject({
      enableSsh: true, enableSftp: true, sshTunnels: [], runScripts: [{ delay: 500, script: '' }]
    })
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(host).toHaveCount(0)

    // Inspect the first render that makes Save available, before later rows mount.
    const openAndCheckField = (id, selector) => page.evaluate(({ id, selector }) => {
      const record = window.store.bookmarks.find(item => item.id === id)
      return new Promise(resolve => {
        const observer = new window.MutationObserver(() => {
          if (!document.querySelector('.bf-actions')) return
          observer.disconnect()
          resolve(!!document.querySelector(selector))
        })
        observer.observe(document.body, { childList: true, subtree: true })
        window.store.openBookmarkEdit(record)
      })
    }, { id, selector })
    // Saving the default empty command shouldn't slow down the next open.
    expect(await openAndCheckField((await created()).id, '#ssh-form_description')).toBe(false)
    await expect(page.locator('#ssh-form_description')).toBeAttached()
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(host).toHaveCount(0)

    const saved = () => page.evaluate(() =>
      window.store.bookmarks.find(item => item.id === 'mobile-edit'))
    await page.evaluate(() => {
      const record = {
        id: 'mobile-edit',
        type: 'ssh',
        port: 22,
        host: '127.0.0.1',
        username: 'sample',
        quickCommands: [{ name: 'sample', command: 'pwd' }],
        enableSftp: false,
        proxy: 'socks5://127.0.0.1:7171',
        term: 'xterm-256color'
      }
      window.store.addItem(record, 'bookmarks')
      window.store.openBookmarkEdit(record)
    })
    const tree = page.locator('.model-bookmark-tree-wrap')
    const tabs = page.locator('.bf-tabs [role=tab]')
    await host.fill('127.0.0.2')
    await expect(tree).toHaveCount(0)
    await expect(page.locator('.bf-card')).toHaveCount(1)
    await save.click()
    await expect.poll(saved).toMatchObject({
      host: '127.0.0.2',
      enableSftp: false,
      term: 'xterm-256color',
      quickCommands: [{ command: 'pwd' }],
      proxy: 'socks5://127.0.0.1:7171'
    })

    await tabs.nth(1).click()
    const group = page.locator('details.ssh-algorithms').first()
    await expect(group).toBeAttached()
    await expect(page.locator('.ssh-algorithm-row')).toHaveCount(0)
    await group.locator('summary').click()
    await expect(page.locator('details.ssh-algorithms:has(.ssh-algorithm-row)')).toHaveCount(1)
    await page.locator('#ssh-form_proxy').fill('socks5://127.0.0.1:9091')
    await page.setViewportSize({ width: 980, height: 600 })
    await tabs.first().click()
    await expect(host).toHaveValue('127.0.0.2')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.setting-mobile-back-btn').click()
    await expect(tree).toBeVisible()
    await page.evaluate(() => { window.store.settingMobileView = 'content' })
    await save.click()
    await expect.poll(saved).toMatchObject({ proxy: 'socks5://127.0.0.1:9091' })

    // Imported settings still need validation before their tab ever opens.
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(host).toHaveCount(0)
    await page.evaluate(() => {
      const record = {
        id: 'mobile-invalid',
        type: 'ssh',
        host: '127.0.0.1',
        username: 'sample',
        port: 22,
        runScripts: [{ type: 'expect', prompt: 'Ready?', response: 'yes' }],
        proxy: 'a'.repeat(1025),
        fontFamily: 'a'.repeat(131)
      }
      window.store.addItem(record, 'bookmarks')
    })
    // Nested prompt and response validators must be present immediately.
    expect(await openAndCheckField('mobile-invalid', '.bf-card input[aria-label="Prompt"]')).toBe(true)
    await host.fill('127.0.0.3')
    await save.click()
    await expect(page.locator('.message-item.warning .message-content')).toContainText('1024')
    const invalidHost = () => page.evaluate(() =>
      window.store.bookmarks.find(item => item.id === 'mobile-invalid').host)
    expect(await invalidHost()).toBe('127.0.0.1')
    await tabs.nth(1).click()
    const errors = page.locator('.bf-card .ant-form-item-explain-error')
    await expect(errors).toHaveText(['1024 chars max', '130 chars max'])
    await page.locator('#ssh-form_proxy').fill('socks5://127.0.0.1:9092')
    await page.locator('#ssh-form_fontFamily').fill('monospace')
    await expect(errors).toHaveCount(0)
    await save.click()
    await expect.poll(invalidHost).toBe('127.0.0.3')
  } finally {
    await app.close()
  }
})

test('the history dialog saves a snapshot and falls back when its selected group disappears', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    await page.evaluate(() => {
      const { store } = window
      store.bookmarkGroups.push({ id: 71, title: 'Transient group', bookmarkIds: [] })
      store.history.unshift({
        id: 'source',
        time: Date.now(),
        tab: { type: 'ssh', host: 'fixture.example', category: 71, parentId: 'old-tab' }
      })
      store.setOpenedSideBar('bookmarks')
      store.handleSidebarPanelTab('history')
    })
    const row = page.locator('.sidebar-panel-history .item-list-unit').filter({ hasText: 'fixture.example' })
    await row.hover()
    await row.locator('.list-item-bookmark').click()
    const modal = page.locator('.bookmark-from-history-modal')
    await modal.locator('.ant-select').click()
    const option = page.locator('.ant-select-dropdown:visible').getByText('Transient group')
    await expect(option).toBeVisible()
    // A delayed terminal startup must not dismiss the picker mid-selection.
    await page.locator('.xterm-helper-textarea').first().evaluate(input => input.focus())
    await expect(modal.getByRole('combobox')).toBeFocused()
    await option.click()
    await expect(modal).toContainText('Transient group')
    await page.evaluate(() => {
      const { store } = window
      store.bookmarkGroups.splice(store.bookmarkGroups.findIndex(group => group.id === 71), 1)
      store.history.find(item => item.id === 'source').tab.host = 'changed.example'
    })
    await page.locator('.custom-modal-footer-buttons .ant-btn-primary').click()
    await expect(modal).toHaveCount(0)
    const saved = await page.evaluate(() => {
      const { store } = window
      const item = store.bookmarks.find(bookmark => bookmark.host === 'fixture.example')
      const group = store.bookmarkGroups.find(group => group.id === 'default')
      return { item, member: group?.bookmarkIds.includes(item?.id) }
    })
    expect(saved.member).toBe(true)
    expect(saved.item).not.toHaveProperty('category')
    expect(saved.item).not.toHaveProperty('parentId')
  } finally {
    await app.close()
  }
})
