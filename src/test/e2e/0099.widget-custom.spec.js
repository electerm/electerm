/**
 * Custom (user) widgets: import a folder into DATA_PATH/widgets, list it next to
 * the built-ins, and render the widget's own UI in electerm-widget://<id>/ with
 * the window.electerm bridge wired to the host.
 */

const { _electron: electron, test, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const appOptions = require('./common/app-options')

test.setTimeout(90000)

const WIDGETS = path.resolve(process.cwd(), 'src/test/fixtures/widgets')

test('online widgets combine category, tags and search', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(() => {
      // Registry fetches use the desktop channel, outside browser routing.
      const socket = window.et.commonWs
      const send = socket.send
      const base = { status: 'public', ref: 'a'.repeat(40), digest: 'sha256:' + 'b'.repeat(64) }
      const widgets = [
        { ...base, id: 'split', categories: ['Interface', 'File Transfer'], tags: ['SFTP', 'layout', ' Layout ', null] },
        { ...base, id: 'server', categories: ['File Transfer'], tags: ['sftp'] },
        { ...base, id: 'panes', categories: ['Interface'], tags: ['layout'] },
        { ...base, id: 'legacy', tags: 'invalid' }
      ]
      socket.send = msg => {
        if (msg.action === 'fetch' && msg.options.url.endsWith('/index.json')) {
          return socket.receive({ id: msg.id, data: { widgets } })
        }
        if (msg.action === 'fetch' && msg.options.url.endsWith('/revocations.json')) {
          return socket.receive({ id: msg.id, data: { revocations: [] } })
        }
        send(msg)
      }
      window.store.openWidgetsModal()
    })
    await page.getByRole('tab', { name: 'Online', exact: true }).click()
    const names = page.locator('.ow-item-head > span:first-child')
    const search = page.locator('.ow-filters').getByRole('searchbox')
    const category = page.getByRole('combobox', { name: 'Category' })
    const tags = page.getByRole('combobox', { name: 'Tags' })
    const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    const badges = page.locator('.ow-item').first().locator('.ow-labels')
    await expect(names).toHaveText(['split', 'server', 'panes', 'legacy'])
    await expect(badges.getByRole('button')).toHaveText([
      'Interface', 'File Transfer', 'SFTP', 'layout'
    ])
    await search.fill('sftp')
    await expect(names).toHaveText(['split', 'server'])
    await search.fill('interface')
    await expect(names).toHaveText(['split', 'panes'])
    await search.clear()
    await category.click()
    await expect(options).toHaveText(['File Transfer', 'Interface'])
    await options.getByText('File Transfer').click()
    await expect(names).toHaveText(['split', 'server'])
    await tags.click()
    await expect(options).toHaveText(['layout', 'SFTP'])
    // "panes" also has the layout tag but belongs to a different category.
    await options.getByText('layout').click()
    await expect(names).toHaveText(['split'])
    await options.getByText('SFTP').click()
    await tags.press('Escape')
    await expect(names).toHaveText(['split'])
    await search.fill('server')
    await expect(page.getByText('No widgets found.')).toBeVisible()
    await search.clear()
    await page.locator('.ow-filters .ant-select-single .ant-select-clear').click()
    await expect(names).toHaveText(['split'])

    // Row badges replace the current filters, even when already selected.
    const layout = badges.getByRole('button', { name: 'layout' })
    await layout.click()
    await expect(names).toHaveText(['split', 'panes'])
    await search.fill('split')
    await badges.getByRole('button', { name: 'File Transfer' }).click()
    await expect(search).toHaveValue('')
    await expect(page.locator('.ow-filters .ant-select-single')).toContainText('File Transfer')
    await expect(page.locator('.ow-filters .ant-select-multiple')).toContainText('Tags')
    await expect(names).toHaveText(['split', 'server'])
    await search.fill('split')
    await layout.press('Enter')
    await expect(search).toHaveValue('')
    await expect(page.locator('.ow-filters .ant-select-single')).toContainText('Category')
    await expect(page.locator('.ow-filters .ant-select-multiple')).toContainText('layout')
    await expect(names).toHaveText(['split', 'panes'])
    await page.locator('.ow-filters .ant-select-multiple .ant-select-clear').click()
    await expect(names).toHaveText(['split', 'server', 'panes', 'legacy'])
  } finally {
    await app.close()
  }
})

test('custom widget UI talks to the host', async () => {
  const dataPath = appOptions.env.DATA_PATH
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded === true, null, { timeout: 30000 })

    // 1. install: whole folder copied into DATA_PATH/widgets/<id>
    const imported = await page.evaluate(
      (dir) => window.pre.runGlobalAsync('importWidget', dir, false),
      path.join(WIDGETS, 'hello-ui')
    )
    assert.deepEqual(imported, { id: 'hello-ui', success: true })

    const installedDir = path.join(dataPath, 'widgets', 'hello-ui')
    assert.ok(fs.existsSync(path.join(installedDir, 'ui', 'app.js')), 'nested file copied')
    assert.ok(fs.existsSync(path.join(installedDir, 'ui', 'style.css')), 'stylesheet copied')

    // 2. listed next to the built-ins, metadata read from package.json
    const widgets = await page.evaluate(() => window.store.listWidgets())
    const hello = widgets.find(w => w.id === 'hello-ui')
    assert.ok(hello, 'hello-ui is listed')
    assert.equal(hello.builtin, false)
    assert.equal(hello.state, 'ok')
    assert.equal(hello.info.name, 'Hello UI')
    assert.equal(hello.info.ui, 'ui/index.html')
    assert.ok(widgets.some(w => w.id === 'ssh-server' && w.builtin === true))

    // 3. the list UI: import is its own labelled row above the search box (as a
    //    search addon it read as part of the search feature); delete only on
    //    user widgets, revealed on hover like every other list action
    await page.evaluate(() => window.store.openWidgetsModal())
    await page.waitForSelector('.item-type-widgets .item-list-unit')
    const contact = page.getByRole('link', { name: 'Just ask electerm author to create one for you(free)' })
    await expect(contact).toHaveAttribute('href', 'https://electerm.org/contact')
    await page.evaluate(() => { window.pre.openExternal = url => { window.widgetContactURL = url } })
    await contact.click()
    assert.equal(await page.evaluate(() => window.widgetContactURL), 'https://electerm.org/contact')
    assert.equal(await page.locator('.item-type-widgets .anticon-import').count(), 1)
    const importRow = await page.evaluate(() => {
      const list = document.querySelector('.item-type-widgets')
      const row = list.querySelector('.widgets-import-row')
      const btn = row.querySelector('.anticon-import').closest('button')
      const b = btn.getBoundingClientRect()
      const r = row.getBoundingClientRect()
      const input = list.querySelector('input').getBoundingClientRect()
      return {
        text: btn.innerText.trim(),
        groupedWithSearch: !!btn.closest('.ant-input-search, .ant-space-compact'),
        aboveSearch: b.bottom <= input.top,
        fillsRow: Math.abs(b.width - r.width) < 1,
        rowWidth: Math.round(r.width),
        listWidth: Math.round(list.getBoundingClientRect().width),
        helpIcons: btn.querySelectorAll('.anticon-question-circle').length
      }
    })
    assert.equal(importRow.text, 'Import', 'import carries a label, not just an icon')
    assert.equal(importRow.groupedWithSearch, false, 'not a search addon')
    assert.equal(importRow.aboveSearch, true, 'own row above the search box')
    assert.equal(importRow.fillsRow, true)
    assert.equal(importRow.rowWidth, importRow.listWidth, 'the row itself is list-wide')
    assert.equal(importRow.helpIcons, 1, 'wiki help icon sits inside the import button')
    // the icon must link at the wiki page, not just exist
    const helpIcon = page.locator('.widgets-import-row .anticon-question-circle')
    const helpBox = await helpIcon.boundingBox()
    let helpHref = ''
    for (let i = 0; i < 10 && !helpHref; i++) {
      await page.mouse.move(helpBox.x + helpBox.width / 2, helpBox.y + helpBox.height / 2)
      await page.waitForTimeout(200)
      helpHref = await page.evaluate(() => {
        const a = document.querySelector('.ant-tooltip:not(.ant-tooltip-hidden) a')
        return a ? a.getAttribute('href') : ''
      })
    }
    assert.equal(helpHref, 'https://github.com/electerm/electerm/wiki/User-widget-guide')
    const repoInput = page.getByPlaceholder('owner/repo or https://github.com/owner/repo')
    await helpIcon.click()
    assert.equal(await repoInput.isVisible(), false, 'help does not open the import dialog')
    await page.locator('.widgets-import-row button').click()
    await repoInput.waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await repoInput.waitFor({ state: 'hidden' })
    const row = page.locator('.item-type-widgets .item-list-unit', { hasText: 'Hello UI' })
    assert.equal(await row.count(), 1)
    const builtinRow = page.locator('.item-type-widgets .item-list-unit', { hasText: 'SSH Server' })
    assert.equal(await builtinRow.locator('.list-item-remove').count(), 0)
    // A real pointer move, retried: the list fills in asynchronously, so a
    // single move can land on the row before it settles. (playwright's hover()
    // does not set :hover in this modal at all — matches(':hover') stays false.)
    const icon = row.locator('.list-item-remove')
    let visible = false
    for (let i = 0; i < 10 && !visible; i++) {
      const box = await row.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.waitForTimeout(150)
      visible = await icon.isVisible()
    }
    assert.equal(visible, true, 'delete control appears on hover')
    const iconBox = await icon.boundingBox()
    assert.ok(iconBox.width > 8 && iconBox.height > 8, 'delete control has a hit area')

    // 4. the panel renders the widget's own document
    await page.evaluate((widget) => {
      window.store.settingTab = 'widgets'
      window.store.setSettingItem(widget)
    }, hello)
    await expect(contact).toHaveCount(0)

    const frame = await (async () => {
      for (let i = 0; i < 100; i++) {
        const f = page.frames().find(fr => fr.url().startsWith('electerm-widget://hello-ui/'))
        if (f) {
          return f
        }
        await page.waitForTimeout(100)
      }
      throw new Error('widget frame missing: ' + page.frames().map(f => f.url()).join(' | '))
    })()
    assert.match(frame.url(), /electerm-widget:\/\/hello-ui\/ui\/index\.html/)
    assert.equal(await page.locator('.cwp-frame').count(), 1)

    // 4. theme variables and init data arrive through the bridge
    await frame.waitForFunction(() => document.body.textContent.includes('bridge ready'))
    const init = await frame.evaluate(() => ({
      id: window.electerm.id,
      out: document.getElementById('out').textContent,
      background: window.getComputedStyle(document.body).backgroundColor,
      mainVar: window.getComputedStyle(document.documentElement).getPropertyValue('--main').trim()
    }))
    assert.equal(init.id, 'hello-ui')
    assert.match(init.out, /bridge ready: hello-ui \/ (dark|light)/)
    assert.ok(init.mainVar, 'theme variables are forwarded')
    assert.notEqual(init.background, 'rgba(0, 0, 0, 0)', 'widget inherits a real background')

    // 5. window.electerm.call reaches the main-process module
    await frame.click('#greet')
    await frame.waitForFunction(() => document.getElementById('out').textContent.includes('Hello'))
    assert.equal(await frame.textContent('#out'), 'Hello, world!')

    // arguments and errors survive the boundary
    await frame.fill('#name', 'electerm')
    await frame.click('#upper')
    await frame.waitForFunction(() => document.getElementById('out').textContent === 'ELECTERM')

    await frame.evaluate(async () => {
      try {
        await window.electerm.call('notExported')
        document.getElementById('out').textContent = 'NO ERROR'
      } catch (err) {
        document.getElementById('out').textContent = 'rejected: ' + err.message
      }
    })
    assert.match(await frame.textContent('#out'), /rejected: .*does not export the function notExported/)

    await page.screenshot({ path: test.info().outputPath('widget-panel.png') })

    // 6. a passbolt-shaped widget: config, file dialog, main-process calls,
    //    and a tab opened with the secret the widget produced
    await page.evaluate((dir) => window.pre.runGlobalAsync('importWidget', dir, false), path.join(WIDGETS, 'vault-demo'))
    // the OS file dialog cannot be clicked from a spec: answer it in main
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('show-open-dialog-sync')
      ipcMain.handle('show-open-dialog-sync', async () => ['/tmp/demo.key'])
    })
    const vault = await page.evaluate(async () => {
      const list = await window.store.listWidgets()
      return list.find(w => w.id === 'vault-demo')
    })
    await page.evaluate((widget) => window.store.setSettingItem(widget), vault)

    const vaultFrame = await (async () => {
      for (let i = 0; i < 100; i++) {
        const f = page.frames().find(fr => fr.url().startsWith('electerm-widget://vault-demo/'))
        if (f) {
          return f
        }
        await page.waitForTimeout(100)
      }
      throw new Error('vault frame missing')
    })()
    await vaultFrame.waitForFunction(() => window.electerm)
    await vaultFrame.click('#pick')
    await vaultFrame.waitForFunction(() => document.getElementById('key').value === '/tmp/demo.key')
    await vaultFrame.fill('#server', 'https://passbolt.local')
    await vaultFrame.click('#connect')
    await vaultFrame.waitForFunction(() => document.getElementById('search').style.display === 'block')
    await vaultFrame.click('#go')
    await vaultFrame.waitForFunction(() => document.querySelectorAll('#results li').length === 2)

    // 6. config is the widget's own store, never the app config: a widget page
    //    must not be able to read or rewrite electerm settings
    const savedConfig = await vaultFrame.evaluate(() => window.electerm.getConfig())
    assert.equal(savedConfig.demoServerUrl, 'https://passbolt.local')
    assert.equal(await page.evaluate(() => window.store.config.demoServerUrl), undefined)
    assert.equal(
      await page.evaluate(() => Object.keys(window.store.config).includes('demoKeyPath')),
      false
    )

    await vaultFrame.click('#open-1')
    await vaultFrame.waitForFunction(() => document.getElementById('status').textContent.includes('opened ssh'))
    const tab = await page.evaluate(() => {
      const t = window.store.tabs.find(t => t.from === 'widget:vault-demo')
      if (!t) return null
      return {
        host: t.host,
        username: t.username,
        password: t.password,
        // the fixture sends these; a sandboxed widget UI must not get exec
        dangerous: [
          'execLinux', 'execMac', 'execWindows', 'execLinuxArgs',
          'proxyCommand', 'runScripts', 'setEnv', 'interactiveValues',
          'triggers', 'watchers'
        ].filter(k => k in t)
      }
    })
    assert.deepEqual(tab, {
      host: '10.0.0.12',
      username: 'root',
      password: 's3cret',
      dangerous: []
    })

    // 7. uninstall removes the folder and the entry
    await page.evaluate(() => window.pre.runGlobalAsync('deleteWidget', 'vault-demo'))
    assert.equal(fs.existsSync(path.join(dataPath, 'widgets', 'vault-demo')), false)
    const after = await page.evaluate(() => window.store.listWidgets())
    assert.equal(after.some(w => w.id === 'vault-demo'), false)
  } finally {
    await app.close()
  }
})
