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
const {
  TEST_HOST,
  TEST_PASS,
  TEST_USER,
  TEST_PORT
} = require('./common/env')
const e = require('./common/lang')
const extendClient = require('./common/client-extend')
const { ensureFreshRemoteHome } = require('./common/remote-home')

describe('bookmarks', function () {
  it('connects two desktop apps through an Electerm Remote bookmark', require('./common/remote-desktop'))
  it('verifies, remembers and forgets an Electerm Remote server fingerprint', require('./common/remote-trust'))
  it('remembers the Electerm Remote server and starts only the selected mode', require('./common/remote-startup'))

  it('uses localized Electerm Remote labels and copy actions', async () => {
    const app = await electron.launch({ ...appOptions, env: { ...appOptions.env, LC_ALL: 'zh_CN.UTF-8' } })
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await app.evaluate(({ app }) => {
        process.mainModule.require(app.getAppPath() + '/lib/remote-signaling').addresses = () => ['127.0.0.1']
      })
      await expect(page.locator('.remote-host-button')).toHaveAccessibleName('Electerm Remote · 就绪 (0)')
      await page.locator('.remote-host-button').click()
      const panel = page.locator('.remote-settings')
      await expect(panel.locator('#remote-sessions h3')).toHaveText('连接 (0)')
      await expect(panel.getByRole('switch', { name: '启动 Electerm 时自动监听' })).toBeVisible()
      await expect(panel.getByRole('button', { name: '启动共享' })).toBeVisible()
      await expect(panel.getByRole('button', { name: '复制 · 快速连接 · 临时密码' })).toBeVisible()
      await expect(panel.getByRole('button', { name: '刷新 · 临时密码' })).toBeVisible()
      await expect(panel.getByLabel('固定密码')).toHaveAttribute('placeholder', '12–256 个字符')
      await expect(panel.getByLabel('主机地址 (IPv4)')).toBeVisible()
      await expect(panel.getByLabel('端口')).toHaveValue('7443')
      await expect(panel.getByRole('button', { name: '保存密码' })).toBeVisible()
      await expect(panel.getByRole('radiogroup', { name: '模式' })).toBeVisible()
      await panel.getByText('自定义服务器', { exact: true }).click()
      const address = panel.getByRole('textbox', { name: '自定义服务器' })
      await address.fill('example.org:99999')
      await expect(panel.getByRole('alert')).toHaveText('Enter an IPv4 address or hostname and an optional port.')
      await panel.getByText('remote.electerm.org', { exact: true }).click()
      await expect(panel.getByRole('link', { name: '部署自建服务器' })).toBeVisible()
      await panel.getByText('5 min', { exact: true }).getByRole('img').hover()
      await expect(page.getByRole('tooltip').getByRole('link')).toHaveAttribute('href', 'https://github.com/electerm/electerm/wiki/Electerm-Remote')
      await panel.locator('#remote-static-password').fill('test static password')
      await panel.getByRole('button', { name: '保存密码' }).click()
      await expect(panel.getByRole('textbox', { name: '固定链接' })).toBeVisible()
      await expect(panel).toContainText('控制端可以将此链接保存为书签。')
      await expect(panel).toContainText('请单独发送密码，且仅与信任的人分享。')
    } finally {
      await app.close()
    }
  })

  it('saves an Electerm Remote static link and retires it on password deletion', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      extendClient(page, app)
      await page.locator('.remote-host-button').click()
      const panel = page.locator('.remote-settings')
      await panel.getByText('remote.electerm.org', { exact: true }).click()
      const password = panel.locator('#remote-static-password')
      await password.fill('test static password')
      await panel.getByText(e('savePassword'), { exact: true }).click()
      const link = panel.locator('input[aria-label="Static link"]')
      await expect(link).toHaveValue(/^electerm-remote:\/\/remote\.electerm\.org:443\/host\/[a-f0-9]{64}$/)
      await expect(panel.getByRole('heading', { name: 'remote.electerm.org', exact: true })).toBeVisible()
      const address = await link.inputValue()
      const opened = app.waitForEvent('window')
      await page.evaluate(() => window.pre.runGlobalAsync('newWindow'))
      const other = await opened
      await other.locator('.remote-host-button').click()
      const otherLink = other.locator('.remote-settings input[aria-label="Static link"]')
      await expect(otherLink).toHaveValue(address)
      await panel.getByText('Custom server', { exact: true }).click()
      await panel.locator('input[aria-label="Custom server"]').fill('example.org:8443')
      await expect(link).toHaveValue(/^electerm-remote:\/\/example\.org:8443\/host\//)
      expect((await link.inputValue()).split('/').pop()).not.toBe(address.split('/').pop())
      await panel.getByText('remote.electerm.org', { exact: true }).click()
      await expect(link).toHaveValue(address)
      await panel.getByRole('button', { name: e('del') + ' · Static password' }).click()
      await expect(link).toHaveCount(0)
      await expect(otherLink).toHaveCount(0)
      await password.fill('test static password')
      await panel.getByText(e('savePassword'), { exact: true }).click()
      await expect(link).toBeVisible()
      const replacement = await link.inputValue()
      expect(replacement).not.toBe(address)
      await expect(otherLink).toHaveValue(replacement)
      await page.evaluate(() => window.store.hideSettingModal())
      await page.newConnection()
      await page.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
      const form = page.locator('#electerm-remote-form')
      const host = form.locator('#electerm-remote-form_host')
      const save = form.locator('.bf-actions').getByText(e('save'), { exact: true })
      await host.fill('electerm-remote://remote.electerm.org:443/join/' + 'ab'.repeat(16))
      await save.click()
      await expect(host).toHaveAttribute('aria-invalid', 'true')
      await host.fill(replacement)
      await expect(form.locator('#electerm-remote-form_port')).toHaveCount(0)
      await form.locator('#electerm-remote-form_title').fill('Internet desktop')
      await save.click()
      await expect(page.locator('.bf-title-tag')).toContainText('Internet desktop')
      await expect(host).toHaveValue(replacement)
      const bookmark = await page.evaluate(() => window.store.bookmarks.find(b => b.title === 'Internet desktop'))
      expect(bookmark).toMatchObject({ host: 'remote.electerm.org', port: 443, remoteRoom: replacement.split('/').pop() })
      expect(bookmark.password).toBeFalsy()
    } finally {
      await app.close()
    }
  })

  it('saves and reopens an Electerm Remote LAN bookmark without credentials', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      extendClient(page, app)
      await page.newConnection()
      await page.locator('#ssh-form_username').fill('ssh-only')
      await page.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
      const form = page.locator('#electerm-remote-form')
      const host = form.locator('#electerm-remote-form_host')
      const port = form.locator('#electerm-remote-form_port')
      const quality = form.locator('.ant-select:has(#electerm-remote-form_videoQuality)')
      const swap = form.getByRole('switch', { name: 'Ctrl ⇄ Cmd' })
      const save = form.locator('.bf-actions').getByText(e('save'), { exact: true })
      await expect(port).toHaveValue('7443')
      await expect(quality).toContainText('1080p')
      await expect(swap).not.toBeChecked()
      await expect(form.locator('.bf-action-test')).toHaveCount(0)
      await expect(form.locator('input[type=password]')).toHaveCount(1)
      await form.locator('#electerm-remote-form_title').fill('LAN desktop')
      await host.fill('203.0.113.1')
      await save.click()
      await expect(host).toHaveAttribute('aria-invalid', 'true')
      await host.fill('192.168.1.20')
      await port.fill('7444')
      await quality.click()
      await page.locator('.ant-select-item-option').getByText(/4K/).click()
      await swap.click()
      await save.click()
      await expect(page.locator('.bf-title-tag')).toContainText('[Electerm Remote]LAN desktop')
      const bookmark = await page.evaluate(() =>
        window.store.bookmarks.find(item => item.title === 'LAN desktop'))
      expect(bookmark).toMatchObject({
        type: 'electerm-remote', host: '192.168.1.20', port: 7444, videoQuality: 'high', swapCtrlCmd: true
      })
      expect(bookmark).not.toHaveProperty('username')
      expect(bookmark.password).toBeFalsy()
      await expect(host).toHaveValue(bookmark.host)
      await expect(port).toHaveValue('7444')
      await expect(quality).toContainText('4K')
      await expect(swap).toBeChecked()

      await page.evaluate(() => {
        window.store.setConfig({ hideIP: true })
        window.pre.writeClipboard = value => { window.copiedLink = value }
      })
      await form.locator('#electerm-remote-form_password').fill('test-password')
      await page.locator('.bf-heading-actions .anticon-share-alt').click()
      const menu = page.locator('.bookmark-copy-menu:visible')
      const preview = menu.locator('[title^="electerm-remote://"]')
      const masked = 'electerm-remote://:••••@192.168.*.*:7444'
      await expect(preview).toContainText(masked)
      await expect(preview).toHaveAttribute('title', /^electerm-remote:\/\/:••••@192\.168\.\*\.\*:7444/)
      await expect(menu.locator('[title*="192.168.1.20"]')).toHaveCount(0)
      await preview.click()
      expect(await page.evaluate(() => window.copiedLink)).toContain('electerm-remote://:test-password@192.168.1.20:7444')
    } finally {
      await app.close()
    }
  })

  it('shows the formatted bookmark name as plain text in the edit tooltip', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await page.evaluate(() => {
        window.store.setConfig({ hideIP: true })
        window.store.openBookmarkEdit({
          id: 'title-test',
          type: 'ssh',
          title: 'Router',
          color: '#336699',
          host: '192.0.2.10',
          username: 'tester',
          port: 22
        })
      })
      const title = page.locator('.bf-title-tag')
      await expect(title).toHaveAttribute('title', 'Router - tester@192.0.*.*:22')
      await expect(title.locator('.tab-title-tag')).toBeVisible()
    } finally {
      await app.close()
    }
  })

  it('all buttons open proper bookmark tab', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(5500)

    log('button:edit')
    await client.newConnection()
    await delay(2500)
    const sel = '.setting-wrap .ant-tabs-nav-list .ant-tabs-tab-active'
    await client.hasElem(sel)
    const text = await client.getText(sel)
    expect(text).equal(e('bookmarks'))

    log('auto focus works')
    await client.hasFocus('.setting-wrap #ssh-form_host')

    log('default username = ""')
    const v = await client.getValue('.setting-wrap #ssh-form_username')
    expect(v).equal('')

    log('default port = 22')
    const v1 = await client.getValue('.setting-wrap #ssh-form_port')
    expect(v1).equal('22')

    log('save it')
    const bookmarkCountPrev = await client.evaluate(() => {
      return window.store.bookmarks.length
    })
    await client.setValue('.setting-wrap #ssh-form_host', TEST_HOST)
    await client.setValue('.setting-wrap #ssh-form_username', TEST_USER)
    await client.setValue('.setting-wrap #ssh-form_password', TEST_PASS)
    await client.setValue('.setting-wrap #ssh-form_port', TEST_PORT)
    // const list0 = await client.elements('.setting-wrap .tree-item')
    // the primary button is "save and connect", so this opens a real session
    await ensureFreshRemoteHome()
    await client.click('.setting-wrap .ant-btn-primary:visible')
    await delay(1000)
    const bookmarkCount = await client.evaluate(() => {
      return window.store.bookmarks.length
    })
    // const list = await client.elements('.setting-wrap .tree-item')
    // await delay(100)
    expect(bookmarkCount).equal(bookmarkCountPrev + 1)
    await electronApp.close().catch(console.log)
  })
})
