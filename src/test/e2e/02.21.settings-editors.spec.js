const { test, expect, _electron: electron } = require('@playwright/test')
const { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

const cases = [
  {
    locale: 'en_US.UTF-8',
    appearance: 'Appearance',
    connections: 'Sessions',
    jump: 'Jump to section',
    formLabel: 'Form',
    folderError: 'Choose a writable log folder',
    minimum: 'sshReadyTimeout must be minimum 100',
    argumentsLabel: 'macOS · Arguments',
    empty: 'No data',
    passwordToggle: 'Show',
    backgroundFilters: ['Opacity', 'Blur', 'Brightness', 'Grayscale', 'Contrast'],
    tabNumber: 'Tab number',
    randomShapes: 'Random shapes',
    shortcutConflict: 'Shortcut already exists',
    invalidPattern: 'keywords[0].keyword is not a valid RegExp',
    cursorOptions: 'cursorStyle must be one of [block, underline, bar]'
  },
  {
    locale: 'zh_CN.UTF-8',
    appearance: '外观',
    connections: '连接',
    jump: '跳转到分组',
    formLabel: '表单',
    folderError: '请选择可写入的日志文件夹',
    minimum: 'sshReadyTimeout最小值为100',
    argumentsLabel: 'macOS · 参数',
    empty: '暂无数据',
    passwordToggle: '显示',
    backgroundFilters: ['不透明度', '模糊', '亮度', '灰度', '对比度'],
    tabNumber: '标签页编号',
    randomShapes: '随机图形',
    shortcutConflict: '该快捷键已被占用',
    invalidPattern: 'keywords[0].keyword不是一个有效的RegExp',
    cursorOptions: 'cursorStyle必须是其中一个[block, underline, bar]'
  }
]

for (const labels of cases) {
  test(`General and Terminal support search, immediate edits and validated JSON (${labels.locale})`, () => checkEditors(labels))
}

test('pending JSON theme changes survive a switch to Form and preserve newer edits', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    const form = await page.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.hotkeyChanges = []
      window.pre.runGlobalAsync = async (method, ...args) => {
        if (method === 'listItermThemes') {
          await new Promise(resolve => { window.releaseThemes = resolve })
        }
        if (method === 'changeHotkey') {
          window.hotkeyChanges.push(args[0])
          return true
        }
        return run(method, ...args)
      }
      window.store.openSetting()
      return window.translate('settingsForm')
    })
    const panel = page.locator('.preferences')
    await panel.getByText('JSON', { exact: true }).click()
    const editor = panel.getByRole('textbox', { name: 'JSON', exact: true })
    // Clearing the existing accelerator must be a real edit in this patch.
    expect(JSON.parse(await editor.inputValue()).hotkey).toBeTruthy()
    await editor.fill('{"theme":"iterm#3024 Day","keyword2FA":"first","hotkey":""}')
    await page.waitForFunction(() => typeof window.releaseThemes === 'function')
    await editor.fill('{"keyword2FA":"second"}')
    await panel.getByText(form, { exact: true }).click()
    await panel.locator('#setting-keyword2FA').fill('third')
    await page.evaluate(() => {
      // A sync can replace a hotkey while catalog validation is pending.
      window.store.setConfig({ hotkey: 'Control+1' })
      window.releaseThemes()
    })
    await expect.poll(() => page.evaluate(() => window.store.getActiveTheme().id)).toBe('iterm#3024 Day')
    expect(await page.evaluate(() => window.store.config.keyword2FA)).toBe('third')
    expect(await page.evaluate(() => window.store.config.hotkey)).toBe('Control+1')
    expect(await page.evaluate(() => window.hotkeyChanges)).toEqual([])
  } finally {
    await app.close()
  }
})

test('reset restores a hotkey already sent to the native host', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    const { form, initial } = await page.evaluate(() => {
      const run = window.pre.runGlobalAsync
      window.hotkeyChanges = []
      window.pre.runGlobalAsync = async (method, ...args) => {
        if (method !== 'changeHotkey') return run(method, ...args)
        window.hotkeyChanges.push(args[0])
        if (!args[0]) await new Promise(resolve => { window.finishRegistration = resolve })
        return true
      }
      window.store.openSetting()
      return { form: window.translate('settingsForm'), initial: window.store.config.hotkey }
    })
    const panel = page.locator('.preferences')
    await panel.getByText('JSON', { exact: true }).click()
    await panel.getByRole('textbox', { name: 'JSON', exact: true }).fill('{"hotkey":""}')
    await page.waitForFunction(() => typeof window.finishRegistration === 'function')
    await panel.getByText(form, { exact: true }).click()
    await panel.locator('.preferences-reset').click()
    await page.evaluate(() => window.finishRegistration())
    await expect.poll(() => page.evaluate(() => window.hotkeyChanges)).toEqual(['', initial])
    expect(await page.evaluate(() => window.store.config.hotkey)).toBe(initial)
  } finally {
    await app.close()
  }
})

test('large keyword lists mount one page and preserve edits across settings switches', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    const rules = Array.from({ length: 200 }, (_, i) => ({ keyword: 'rule' + i, color: 'red' }))
    // Imported lists can already contain an invalid pattern on another page.
    rules[0].keyword = '['
    const [terminalName, commonName, keywordName] = await page.evaluate(keywords => {
      window.store.setConfig({ keywords })
      window.store.openSetting()
      return ['terminal', 'common', 'keyword'].map(key => window.translate(key))
    }, rules)
    const nav = page.locator('.preferences-nav')
    const terminal = nav.getByText(terminalName, { exact: true })
    await terminal.click()
    const editor = page.locator('[data-setting="keywords"]')
    const rows = editor.locator('.settings-keyword')
    await expect(rows).toHaveCount(10)
    await editor.locator('.ant-pagination-item-2').click()
    const input = rows.first().getByRole('textbox')
    await expect(input).toHaveValue('rule10')
    await input.fill('[')
    await expect(editor.locator('.ant-form-item-explain-error')).toBeVisible()
    const saved = () => page.evaluate(() => window.store.config.keywords)
    expect(await saved()).toEqual(rules)
    await editor.getByRole('button').filter({ hasText: /#1(?!\d)/ }).click()
    await expect(input).toHaveValue('[')
    await input.fill('corrected')
    expect(await saved()).toEqual(rules)
    await editor.getByRole('button').filter({ hasText: '#11' }).click()
    await expect(input).toHaveValue('[')
    await expect(editor.locator('.ant-form-item-explain-error')).toBeVisible()
    await input.fill('edited')
    rules[0].keyword = 'corrected'
    rules[10].keyword = 'edited'
    expect(await saved()).toEqual(rules)
    await editor.getByRole('button').filter({ hasText: keywordName }).click()
    await expect(rows).toHaveCount(1)
    await expect(input).toHaveValue('')
    await rows.getByRole('button').click()
    await expect(input).toHaveValue('rule190')
    await nav.getByText(commonName, { exact: true }).click()
    await expect(rows).toHaveCount(0)
    await terminal.click()
    await expect(rows).toHaveCount(10)
    expect(await saved()).toEqual(rules)
  } finally {
    await app.close()
  }
})

test('Swedish settings validation and new bookmark labels', async () => {
  const options = isolatedAppOptions(test.info().outputPath('profile'))
  options.env.LC_ALL = 'sv_SE.UTF-8'
  const app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.activeTabId && window.store.configLoaded && !window.store.initLoadingData)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1250, 820))
    await page.evaluate(() => window.store.openSetting())
    const panel = page.locator('.preferences')
    await panel.getByText('JSON', { exact: true }).click()
    await panel.getByRole('textbox', { name: 'JSON', exact: true }).fill('{"sshReadyTimeout":-1}')
    await expect(panel.getByRole('alert')).toHaveText('sshReadyTimeout måste vara minst 100')

    await page.evaluate(() => window.store.handleChangeSettingTab('bookmarks'))
    await page.locator('.setting-row-left').getByTitle('Nytt bokmärke', { exact: true }).click()
    await expect(page.locator('.bf-title')).toContainText('Nytt bokmärke')
  } finally {
    await app.close()
  }
})

async function checkEditors (labels) {
  const { locale, appearance, connections, jump, formLabel, folderError } = labels
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'electerm-settings-editors-'))
  const options = isolatedAppOptions(root)
  options.env.LC_ALL = locale
  let app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.activeTabId && window.store.configLoaded && !window.store.initLoadingData)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1250, 820))
    await page.evaluate(() => {
      window.localStorage.setItem('customEditorCommand', 'code --wait')
      window.localStorage.setItem('customEditorAutoOpen', 'true')
      window.store.openSetting()
    })
    const panel = page.locator('.preferences')
    const { searchName, terminalName } = await page.evaluate(() => ({
      searchName: window.translate('search'),
      terminalName: window.translate('terminal')
    }))
    const search = panel.getByRole('textbox', { name: searchName })
    const editor = panel.getByRole('textbox', { name: 'JSON', exact: true })
    const read = key => page.evaluate(key => window.store.config[key], key)
    const form = () => panel.getByText(formLabel, { exact: true }).click()
    const json = () => panel.getByText('JSON', { exact: true }).click()

    await expect(search).toBeVisible()
    await expect(panel.getByRole('combobox', { name: labels.argumentsLabel, exact: true })).toBeVisible()
    await expect(panel.locator('[data-setting=loginPassword]').getByRole('button', { name: labels.passwordToggle, exact: true })).toHaveCount(1)
    const hotkey = panel.locator('[data-setting=hotkey]')
    const activeTab = await page.evaluate(() => window.store.activeTabId)
    await hotkey.locator('.shortcut-edit-icon').click()
    await hotkey.getByRole('textbox').press('Alt+w')
    await expect(page.getByText(labels.shortcutConflict, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => window.store.activeTabId)).toBe(activeTab)
    await hotkey.getByRole('textbox').press('Escape')
    await panel.getByRole('combobox', { name: jump, exact: true }).click()
    await page.locator('.ant-select-dropdown').getByText(connections, { exact: true }).click()
    await expect(panel.locator('[data-setting=enableGlobalProxy]')).toBeInViewport()
    await search.fill(appearance)
    await expect(panel.locator('[data-setting=theme]')).toBeVisible()
    await expect(panel.locator('[data-setting=fontSize]')).toBeVisible()
    await search.fill('external editor')
    const command = panel.locator('#setting-customEditorCommand')
    const autoOpen = panel.locator('#setting-customEditorAutoOpen')
    await expect(command).toHaveValue('code --wait')
    await expect(autoOpen).toBeChecked()
    await autoOpen.click()
    await expect(autoOpen).not.toBeChecked()
    await expect(command).toHaveValue('code --wait')
    await command.fill('another-editor')
    await search.fill('keyword2fa')
    await expect(panel.locator('[data-setting]')).toHaveCount(1)
    const input = panel.locator('#setting-keyword2FA')
    await input.fill('')
    await input.pressSequentially('otp,test')
    await expect(input).toHaveValue('otp,test')
    await expect(input).toBeFocused()
    expect(await read('keyword2FA')).toBe('otp,test')

    await json()
    const initial = JSON.parse(await editor.inputValue())
    expect(initial.keyword2FA).toBe('otp,test')
    expect(initial).not.toHaveProperty('loginPassword')
    expect(initial).not.toHaveProperty('allowMultiInstance')
    expect(initial).not.toHaveProperty('customEditorCommand')
    expect(initial).not.toHaveProperty('customEditorAutoOpen')
    expect(initial).not.toHaveProperty('syncSetting')
    await editor.fill('{"keyword2FA":')
    await expect(panel.getByRole('alert')).toBeVisible()
    expect(await read('keyword2FA')).toBe('otp,test')
    await editor.fill('{"keyword2FA":"partial","sshReadyTimeout":-1}')
    await expect(panel.getByRole('alert')).toHaveText(labels.minimum)
    expect(await read('keyword2FA')).toBe('otp,test')
    await editor.fill('{"keyword2FA":"partial","fontSize":16}')
    await expect(panel.getByRole('alert')).toContainText('fontSize')
    expect(await read('keyword2FA')).toBe('otp,test')
    await editor.fill('{"keyword2FA":"updated","onStartSessions":["bookmark-id"]}')
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect(await read('keyword2FA')).toBe('updated')
    expect(await read('onStartSessions')).toEqual(['bookmark-id'])
    await form()
    await expect(input).toHaveValue('updated')
    await json()
    await editor.fill('{"leftSideBarIcons":[]}')
    expect(await read('leftSideBarIcons')).toEqual([])
    await form()
    await search.fill('leftSideBarIcons')
    const selectedIcons = panel.locator('[data-setting=leftSideBarIcons] .ant-select-selection-item')
    await expect(selectedIcons).toHaveCount(6)
    await json()
    expect(JSON.parse(await editor.inputValue()).leftSideBarIcons).toEqual([
      'bookmarks', 'quickConnect', 'remoteHost', 'setting', 'settingSync', 'widgets'
    ])
    const remote = page.locator('.sidebar-bar').getByRole('button', { name: 'Electerm Remote' })
    await expect(remote).toHaveCount(1)
    await editor.fill('{"leftSideBarIcons":["bookmarks"]}')
    await form()
    await expect(selectedIcons).toHaveCount(1)
    await expect(remote).toHaveCount(0)
    await search.fill(terminalName + ' cursor')
    await expect(panel.locator('[data-setting=cursorStyle]')).toBeVisible()
    await expect(panel.locator('h3').first()).toContainText(terminalName)

    await page.locator('.item-type-setting').getByText(terminalName, { exact: true }).click()
    await expect(panel.locator('#setting-fontSize')).toBeVisible()
    await search.fill('trzsz')
    const download = panel.locator('[data-setting=terminalDownloadDirectory]')
    const folder = download.getByRole('textbox')
    await expect(folder).toHaveValue('')
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialogSync = () => [directory]
    }, root)
    await download.getByRole('button', { name: await page.evaluate(() => window.translate('chooseFolder')) }).click()
    await expect(folder).toHaveValue(root)
    await folder.fill('')
    expect(await read('terminalDownloadDirectory')).toBe('')
    await folder.fill(root)
    const background = panel.locator('[data-setting=terminalBackgroundImagePath]')
    for (const filter of labels.backgroundFilters) {
      await search.fill(filter)
      await expect(background.getByText(filter, { exact: true })).toBeVisible()
    }
    await search.fill(labels.tabNumber)
    const backgroundInput = background.getByRole('combobox')
    await backgroundInput.click()
    const presets = page.locator('.ant-select-dropdown:visible')
    await expect(presets.getByText(labels.tabNumber, { exact: true })).toBeVisible()
    await expect(presets.getByText('🎨 ' + labels.randomShapes, { exact: true })).toBeVisible()
    await backgroundInput.press('Escape')
    await search.fill('fontSize')
    const fontSize = panel.locator('#setting-fontSize')
    await fontSize.fill('19')
    expect(await read('fontSize')).toBe(19)
    await json()
    const terminal = JSON.parse(await editor.inputValue())
    expect(terminal.terminalDownloadDirectory).toBe(root)
    expect(terminal.fontSize).toBe(19)
    expect(terminal).not.toHaveProperty('keyword2FA')
    await editor.fill('{"fontSize":20,"keywords":[{"keyword":"[","color":"red"}]}')
    await expect(panel.getByRole('alert')).toHaveText(labels.invalidPattern)
    await editor.fill('{"fontSize":20,"cursorStyle":"invalid"}')
    await expect(panel.getByRole('alert')).toHaveText(labels.cursorOptions)
    expect(await read('fontSize')).toBe(19)
    await editor.fill('{"fontSize":20,"cursorStyle":"bar"}')
    expect(await read('fontSize')).toBe(20)
    await editor.fill('{"fontSize":19,"cursorStyle":"bar"}')
    expect(await read('fontSize')).toBe(19)
    await editor.fill(JSON.stringify({ sessionLogPath: join(root, 'missing'), fontSize: 23 }))
    await expect(panel.getByRole('alert')).toHaveText(folderError)
    expect(await read('fontSize')).toBe(19)
    const logs = join(root, 'logs')
    mkdirSync(logs)
    await editor.fill(JSON.stringify({ sessionLogPath: logs, fontSize: 21 }))
    await expect.poll(() => read('sessionLogPath')).toBe(logs)
    expect(readdirSync(logs)).toEqual([])
    expect(await read('fontSize')).toBe(21)
    if (process.platform !== 'win32' && process.getuid() !== 0) {
      const noTraverse = join(root, 'no-traverse')
      mkdirSync(noTraverse, { mode: 0o200 })
      try {
        await editor.fill(JSON.stringify({ sessionLogPath: noTraverse, fontSize: 23 }))
        await expect(panel.getByRole('alert')).toHaveText(folderError)
        expect(await read('fontSize')).toBe(21)
        expect(await read('sessionLogPath')).toBe(logs)
      } finally {
        chmodSync(noTraverse, 0o700)
      }
    }

    // Hold one directory check open across a JSON edit and a switch to Form.
    const nextLogs = join(root, 'next-logs')
    mkdirSync(nextLogs)
    await page.evaluate(() => {
      const open = window.fs.openCustom
      window.fs.openCustom = async (...args) => {
        window.fs.openCustom = open
        await new Promise(resolve => { window.releaseSettingsProbe = resolve })
        return open(...args)
      }
    })
    await editor.fill(JSON.stringify({ sessionLogPath: nextLogs, fontSize: 20, cursorStyle: 'block' }))
    await page.waitForFunction(() => typeof window.releaseSettingsProbe === 'function')
    await editor.fill('{"fontSize":24,"cursorStyle":"bar"}')
    expect(await read('fontSize')).toBe(24)
    await form()
    await expect(fontSize).toHaveValue('24')
    await fontSize.fill('22')
    await page.evaluate(() => window.releaseSettingsProbe())
    await expect.poll(() => read('sessionLogPath')).toBe(nextLogs)
    expect(await read('fontSize')).toBe(22)
    expect(await read('cursorStyle')).toBe('bar')
    expect(readdirSync(nextLogs)).toEqual([])

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(450, 760))
    await page.locator('.item-type-setting').getByText(terminalName, { exact: true }).click()
    await search.fill('cursorBlink')
    await expect(panel.locator('[data-setting]')).toHaveCount(1)
    await panel.getByRole('switch').click()
    expect(await read('cursorBlink')).toBe(true)
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await search.fill('no-matching-setting')
    await expect(panel.locator('.ant-empty-description')).toHaveText(labels.empty)

    // Wait for the existing config writer, then reopen the same isolated profile.
    await expect.poll(() => page.evaluate(async () => {
      const record = await window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'userConfig' })
      return record?.cursorBlink
    })).toBe(true)
    await app.close()
    app = await electron.launch(options)
    const reopened = await app.firstWindow()
    await reopened.waitForFunction(() => window.store?.config.cursorBlink)
    expect(await reopened.evaluate(() => window.store.config.leftSideBarIcons)).toEqual(['bookmarks'])
    expect(await reopened.evaluate(() => window.store.config.terminalDownloadDirectory)).toBe(root)
    expect(await reopened.evaluate(() => window.store.config.fontSize)).toBe(22)
    expect(await reopened.evaluate(() => window.store.config.keyword2FA)).toBe('updated')
    await reopened.evaluate(() => window.store.openSetting())
    await reopened.locator('.preferences-nav button').first().click()
    await expect(reopened.locator('#setting-customEditorAutoOpen')).not.toBeChecked()
    await expect(reopened.locator('#setting-customEditorCommand')).toHaveValue('another-editor')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
}

test('widening Settings keeps typing in the active list search', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && !window.store.initLoadingData)
    await page.setViewportSize({ width: 720, height: 844 })
    await page.waitForFunction(() => window.store.innerWidth === 720)
    await page.evaluate(() => window.store.handleOpenQuickCommandsSetting())
    const panel = page.locator('.setting-tabs-quick-commands')
    const search = panel.locator('.setting-row-left .ant-input-search input').first()
    await search.fill('search')
    await expect(panel.locator('#name')).toHaveCount(0)
    await page.setViewportSize({ width: 1200, height: 844 })
    await expect(panel.locator('#name')).toBeVisible()
    await expect(search).toBeFocused()
    await page.keyboard.type(' again')
    await expect(search).toHaveValue('search again')
  } finally {
    await app.close()
  }
})

test('settings split respects pane minimums and remembers each tab across window sizes', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.activeTabId && window.store.configLoaded && !window.store.initLoadingData)
    const panel = page.locator('.setting-wrap .setting-col')
    const handle = panel.locator('.setting-handle')
    const left = panel.locator('.setting-row-left')
    const right = panel.locator('.setting-row-right')

    async function resizeWindow (width, height = 740) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        BrowserWindow.getAllWindows()[0].setContentSize(w, h)
      }, [width, height])
      await page.waitForFunction(([w, h]) => window.store.innerWidth === w && window.innerHeight === h, [width, height])
    }

    async function startDrag () {
      const grip = await handle.boundingBox()
      const x = grip.x + grip.width / 2
      const y = grip.y + grip.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      return { x, y }
    }

    async function dragTo (fraction) {
      const box = await panel.boundingBox()
      const { y } = await startDrag()
      await page.mouse.move(box.x + box.width * fraction, y, { steps: 5 })
      await page.mouse.up()
    }

    const split = () => left.evaluate(el => el.offsetWidth / el.parentElement.offsetWidth)
    await resizeWindow(1200)
    await page.evaluate(() => window.store.openSetting())
    await expect(left).toHaveCSS('width', '230px')
    await handle.press('ArrowRight')
    await expect(left).toHaveCSS('width', '240px')
    await dragTo(0.01)
    await expect(left).toHaveCSS('width', '200px')
    await dragTo(0.99)
    await expect(right).toHaveCSS('width', '450px')
    // A short drawer can lose some of its usable width to a vertical scrollbar.
    await resizeWindow(1100, 460)
    await expect(right).toHaveCSS('width', '450px')
    // Dragging away and back to a clamped position must preserve the original ratio.
    const { x, y } = await startDrag()
    await page.mouse.move(x - 80, y)
    await expect(right).toHaveCSS('width', '530px')
    await page.mouse.move(x + 40, y)
    await expect(right).toHaveCSS('width', '450px')
    await page.mouse.up()
    await resizeWindow(1200)
    await expect(right).toHaveCSS('width', '450px')
    await dragTo(0.5)
    await expect.poll(split).toBeCloseTo(0.5, 2)

    await resizeWindow(1000)
    await expect.poll(split).toBeCloseTo(0.5, 2)
    // Narrowing the drawer below 800px mid-drag should discard the preview.
    const start = await startDrag()
    await page.mouse.move(start.x - 120, start.y)
    await expect.poll(split).toBeLessThan(0.4)
    await resizeWindow(820)
    await expect(handle).toHaveCount(0)
    await page.mouse.up()
    await expect(left).toBeVisible()
    await expect(right).toHaveCSS('width', '450px')
    await resizeWindow(720)
    await expect(handle).toHaveCount(0)
    await expect(right).toBeHidden()
    await left.locator('button').first().click()
    await expect(right).toBeVisible()
    await expect(left).toBeHidden()
    await resizeWindow(1200)
    await expect.poll(split).toBeCloseTo(0.5, 2)

    await page.evaluate(() => window.store.handleChangeSettingTab('bookmarks'))
    await expect(left).toHaveCSS('width', '440px')
    await dragTo(0.01)
    await expect(left).toHaveCSS('width', '300px')
    await left.locator('button .anticon-edit').click()
    // Cancel is the trailing action and the first to be clipped in a narrow pane.
    const cancel = left.locator('.tree-select-header').getByRole('button').last()
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await cancel.click()
    await expect(left.locator('.tree-select-wrapper')).toHaveCount(0)
    await page.evaluate(() => window.store.handleChangeSettingTab('setting'))
    await expect.poll(split).toBeCloseTo(0.5, 2)
    await handle.dblclick()
    await expect(left).toHaveCSS('width', '230px')
  } finally {
    await app.close()
  }
})
