const { test, expect, _electron: electron } = require('@playwright/test')
const { isolatedAppOptions } = require('./common/isolated-app-options')

async function activeTerminal (page) {
  // A fresh profile per test makes the first start slower than the default 30s
  // action cap, and a longer test timeout does not raise that cap.
  await page.waitForFunction(() => {
    const { store, refs } = window
    return store?.configLoaded && refs.get('term-' + store.activeTabId)?.attachAddon?.hasReceivedInitialData
  }, null, { timeout: 60000 })
  return page.evaluate(() => window.store.activeTabId)
}

test('records, rejects conflicts, and clears a quick command shortcut in settings', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    const tabId = await activeTerminal(page)
    await page.evaluate(id => {
      window.store.updateTab(id, { quickCommands: [{ command: 'pwd', shortcut: 'Shift+Ctrl+F8' }] })
      window.store.handleOpenQuickCommandsSetting()
    }, tabId)
    const form = page.locator('.setting-tabs-quick-commands')
    await form.locator('#name').fill('Shortcut test')
    await form.locator('#commands_0_command').fill('pwd')
    await form.locator('.shortcut-edit-icon').click()
    const input = form.locator('input.shortcut-input, .shortcut-input input')
    await input.press('Control+Shift+F7')
    await expect(input).toHaveValue('ctrl+shift+f7')
    await input.press('Escape')
    await form.locator('.shortcut-edit-icon').click()
    await expect(input).toHaveValue('')
    await input.press('Control')
    await expect(form.locator('.anticon-check')).toHaveCount(0)
    await input.press('Control+Shift+F8')
    await expect(input).toHaveValue('')
    await input.press('Alt+w')
    await expect(input).toHaveValue('')
    expect(await page.evaluate(() => window.store.activeTabId)).toBe(tabId)
    await input.press('Control+Shift+F7')
    await expect(input).toHaveValue('ctrl+shift+f7')
    // Hold the confirmation lookup open to exercise a save immediately after the checkmark.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'keyboard', {
        configurable: true,
        value: {
          getLayoutMap: () => new Promise(resolve => {
            window.finishLayoutLookup = () => {
              delete navigator.keyboard
              resolve(new Map())
            }
          })
        }
      })
    })
    await form.locator('.anticon-check').click()
    const save = form.locator('button[type=submit]')
    await expect(save).toBeDisabled()
    await page.evaluate(() => window.finishLayoutLookup())
    await expect(save).toBeEnabled()
    await expect(form.locator('.edit-shortcut-button')).toHaveText('ctrl+shift+f7')
    // A saved bookmark can claim the chord after capture and before form submission.
    await page.evaluate(() => window.store.addItem({
      id: 'conflicting-bookmark', title: 'Offline', quickCommands: [{ command: 'pwd', shortcut: 'Ctrl+Shift+F7' }]
    }, 'bookmarks'))
    await save.click()
    await expect(form.locator('#name')).toHaveValue('Shortcut test')
    expect(await page.evaluate(() => window.store.quickCommands.some(c => c.name === 'Shortcut test'))).toBe(false)
    await page.evaluate(() => window.store.delItem({ id: 'conflicting-bookmark' }, 'bookmarks'))
    await save.click()
    const command = () => page.evaluate(() =>
      window.store.quickCommands.find(c => c.name === 'Shortcut test'))
    await expect.poll(async () => (await command())?.shortcut).toBe('ctrl+shift+f7')

    await page.evaluate(id => window.store.editQuickCommandItem(id), (await command()).id)
    await form.locator('.shortcut-edit-icon').click()
    await input.press('Control+Shift+F7')
    await expect(input).toHaveValue('ctrl+shift+f7')
    // An import can introduce another owner while the editor is open.
    await page.evaluate(() => window.store.addQuickCommand({
      id: 'imported-shortcut', name: 'Imported', shortcut: 'Shift+Ctrl+F7', command: 'pwd'
    }))
    await form.locator('.anticon-check').click()
    await expect(input).toHaveValue('')
    await input.press('Escape')
    await form.locator('.edit-shortcut-button + button').click()
    await save.click()
    await expect.poll(async () => (await command()).shortcut).toBe('')
  } finally {
    await app.close()
  }
})

test('native hotkeys keep their physical key through recording, saving and reopening settings', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const conflict = await page.evaluate(() => {
      const layout = new Map([['KeyA', 'q'], ['KeyQ', 'a']])
      window.testKeyboardLayout = layout
      Object.defineProperty(navigator, 'keyboard', { value: { getLayoutMap: async () => window.testKeyboardLayout } })
      const original = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = (name, ...args) => {
        if (name !== 'changeHotkey') return original(name, ...args)
        window.registeredTestHotkey = args[0]
        return Promise.resolve(true)
      }
      window.store.setConfig({ hotkey: 'Control+A' })
      window.store.handleOpenQuickCommandsSetting()
      return window.translate('shortcutAlreadyExists')
    })
    const form = page.locator('.setting-tabs-quick-commands')
    await form.locator('.shortcut-edit-icon').click()
    const capture = form.locator('input.shortcut-input, .shortcut-input input')
    await capture.dispatchEvent('keydown', { key: 'q', code: 'KeyA', ctrlKey: true })
    await expect(capture).toHaveValue('ctrl+a')
    await capture.dispatchEvent('keydown', { key: 'a', code: 'KeyQ', ctrlKey: true })
    await expect(page.getByText(conflict, { exact: true })).toBeVisible()
    await expect(capture).toHaveValue('')
    await capture.press('Escape')
    await page.evaluate(() => window.store.openSetting())
    const native = page.locator('[data-setting=hotkey]')
    const label = native.locator('.edit-shortcut-button')
    await expect(label).toHaveText('ctrl+q')
    await native.locator('.shortcut-edit-icon').click()
    const textbox = native.getByRole('textbox')
    await textbox.dispatchEvent('keydown', { key: 'q', code: 'KeyA', ctrlKey: true })
    await expect(textbox).toHaveValue('ctrl+a')
    await native.locator('.anticon-check').click()
    await expect.poll(() => page.evaluate(() => window.registeredTestHotkey)).toBe('Control+Q')
    await expect(label).toHaveText('ctrl+a')
    await page.evaluate(() => window.store.hideSettingModal())
    await expect(native).toBeHidden()
    await page.evaluate(() => window.store.openSetting())
    await expect(label).toHaveText('ctrl+a')

    await native.locator('.shortcut-edit-icon').click()
    await textbox.dispatchEvent('keydown', { key: 'q', code: 'KeyA', ctrlKey: true })
    await expect(textbox).toHaveValue('ctrl+a')
    await page.evaluate(() => { window.testKeyboardLayout = new Map([['KeyA', 'a'], ['KeyQ', 'q']]) })
    await native.locator('.anticon-check').click()
    await expect.poll(() => page.evaluate(() => window.registeredTestHotkey)).toBe('Control+A')
    await expect(label).toHaveText('ctrl+a')

    const invalid = await page.evaluate(() => {
      window.testKeyboardLayout = new Map([['Minus', 'ß'], ['Slash', '-']])
      window.registeredTestHotkey = undefined
      return window.translate('hotkeyNotOk')
    })
    await native.locator('.shortcut-edit-icon').click()
    await textbox.dispatchEvent('keydown', { key: '?', code: 'Minus', ctrlKey: true, shiftKey: true })
    await expect(textbox).toHaveValue('ctrl+shift+-')
    await native.locator('.anticon-check').click()
    await expect(page.getByText(invalid, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => window.store.config.hotkey)).toBe('Control+A')
    expect(await page.evaluate(() => window.registeredTestHotkey)).toBeUndefined()
  } finally {
    await app.close()
  }
})

test('macOS Settings keeps its menu shortcut when the global hotkey is edited on Dvorak', async () => {
  test.skip(process.platform !== 'darwin', 'macOS application menu')
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const conflict = await page.evaluate(() => {
      window.testKeyboardLayout = new Map([['KeyW', ','], ['Comma', 'w']])
      Object.defineProperty(navigator, 'keyboard', { value: { getLayoutMap: async () => window.testKeyboardLayout } })
      const original = window.pre.runGlobalAsync
      window.pre.runGlobalAsync = (name, ...args) => {
        if (name !== 'changeHotkey') return original(name, ...args)
        window.registeredTestHotkey = args[0]
        return Promise.resolve(true)
      }
      window.store.openSetting()
      return window.translate('shortcutAlreadyExists')
    })
    const preferences = page.locator('.preferences')
    const hotkey = preferences.locator('[data-setting=hotkey]')
    await hotkey.locator('.shortcut-edit-icon').click()
    const input = hotkey.getByRole('textbox')
    await input.dispatchEvent('keydown', { key: ',', code: 'KeyW', metaKey: true })
    await expect(page.getByText(conflict, { exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    await input.press('Escape')
    const shortcuts = await page.evaluate(() => window.translate('settingShortcuts'))
    await page.locator('.item-type-setting').getByText(shortcuts, { exact: true }).click()
    const row = page.locator('[data-setting^=app_newTab_]')
    await row.locator('.shortcut-edit-icon').click()
    const record = row.getByRole('textbox')
    await record.dispatchEvent('keydown', { key: 'w', code: 'Comma', metaKey: true })
    await expect(record).toHaveValue('meta+,')
    await page.evaluate(() => {
      window.testKeyboardLayout = new Map([['KeyW', 'w'], ['Comma', ',']])
    })
    await row.locator('.anticon-check').click()
    await expect(record).toHaveValue('')
    await record.press('Escape')
    await page.evaluate(() => {
      window.testKeyboardLayout = new Map([['KeyW', ','], ['Comma', 'w']])
      window.store.openSetting()
    })
    await preferences.getByText('JSON', { exact: true }).click()
    await preferences.getByRole('textbox', { name: 'JSON', exact: true }).fill('{"hotkey":"Command+,"}')
    await expect(preferences.getByRole('alert')).toHaveText(conflict)
    expect(await page.evaluate(() => window.registeredTestHotkey)).toBeUndefined()
  } finally {
    await app.close()
  }
})

test('runs each shortcut press once in the originating terminal', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    const first = await activeTerminal(page)
    await page.evaluate(() => window.store.addTab())
    await page.waitForFunction(id => window.store.activeTabId !== id, first)
    const second = await activeTerminal(page)
    await page.locator(`.tabs .tab[data-id="${first}"]`).click()
    await page.evaluate(({ first, second }) => {
      const { store, refs } = window
      store.addQuickCommand({ id: 'global-test', shortcut: 'ctrl+shift+f7', command: 'global', inputOnly: true })
      store.updateTab(first, {
        quickCommands: [{ shortcut: 'Shift+Ctrl+F8', command: 'bookmark', inputOnly: true }]
      })
      // Observe the exact bytes sent by xterm and the command runner, including
      // accidental repeats or ordinary input leaking through a handled shortcut.
      window.shortcutWrites = []
      for (const id of [first, second]) {
        refs.get('term-' + id).attachAddon._sendData = data => {
          if (data) window.shortcutWrites.push([id, data])
        }
      }
    }, { first, second })
    await page.waitForFunction(() => window.store.currentQuickCommands.some(c => c.command === 'bookmark'))
    const terminal = page.locator('.session-current .xterm-helper-textarea')
    await terminal.focus()
    await page.keyboard.down('Control')
    await page.keyboard.down('Shift')
    await page.keyboard.down('F7')
    await page.keyboard.down('F7') // Chromium sets repeat on the second keydown.
    await page.keyboard.up('F7')
    await page.keyboard.press('F8')
    await page.keyboard.up('Shift')
    await page.keyboard.up('Control')
    await page.locator(`.tabs .tab[data-id="${second}"]`).click()
    await terminal.press('Control+Shift+F7')

    await expect.poll(() => page.evaluate(() => window.shortcutWrites)).toEqual([
      [first, 'global'], [first, 'bookmark'], [second, 'global']
    ])
  } finally {
    await app.close()
  }
})

test('modified wheel runs a quick command only over the active normal terminal buffer', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const result = await page.evaluate(async () => {
      const { store, refs } = window
      const { term } = refs.get('term-' + store.activeTabId)
      const id = 'wheel-test'
      store.addQuickCommand({ id, shortcut: 'alt+▲', command: 'wheel', inputOnly: true })
      const wheel = target => target.dispatchEvent(new window.WheelEvent('wheel', {
        bubbles: true, cancelable: true, altKey: true, deltaY: -1
      }))
      const count = () => store.quickCommands.find(c => c.id === id).clickCount || 0
      wheel(document.body)
      const outside = count()
      await new Promise(resolve => term.write('\x1b[?1049h', resolve))
      wheel(term.element)
      const alternate = count()
      await new Promise(resolve => term.write('\x1b[?1049l', resolve))
      await new Promise(resolve => term.write('\x1b[?1000h\x1b[?1006h', resolve))
      const reports = []
      const listener = term.onData(data => reports.push(data))
      const screen = term.element.querySelector('.xterm-screen')
      const rect = screen.getBoundingClientRect()
      screen.dispatchEvent(new window.WheelEvent('wheel', {
        bubbles: true, cancelable: true, altKey: true, deltaY: -120, clientX: rect.x + 10, clientY: rect.y + 10
      }))
      listener.dispose()
      const mouseMode = count()
      await new Promise(resolve => term.write('\x1b[?1000l\x1b[?1006l', resolve))
      const allowed = wheel(term.element)
      return { outside, alternate, mouseMode, reported: reports.some(data => data.startsWith('\x1b[<')), normal: count(), allowed }
    })
    expect(result).toEqual({ outside: 0, alternate: 0, mouseMode: 0, reported: true, normal: 1, allowed: false })
  } finally {
    await app.close()
  }
})

test('dispatches a modified wheel to the terminal action that owns the binding', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    await page.evaluate(() => window.store.updateConfig({
      shortcuts: {
        terminal_pasteSelected_shortcut: 'alt+▲',
        terminal_pasteSelected_shortcutMac: 'alt+▲'
      }
    }))
    await page.waitForFunction(() =>
      window.refs.get('term-' + window.store.activeTabId).props.config.shortcuts?.terminal_pasteSelected_shortcut === 'alt+▲')
    const result = await page.evaluate(async () => {
      const { store, refs } = window
      const terminal = refs.get('term-' + store.activeTabId)
      const { term } = terminal
      let pastes = 0
      terminal.onPasteSelected = () => { pastes++ }
      const wheel = target => target.dispatchEvent(new window.WheelEvent('wheel', {
        bubbles: true, cancelable: true, altKey: true, deltaY: -1
      }))
      wheel(document.body)
      await new Promise(resolve => term.write('\x1b[?1049h', resolve))
      wheel(term.element)
      const before = pastes
      await new Promise(resolve => term.write('\x1b[?1049l', resolve))
      const allowed = wheel(term.element)
      return { before, pastes, allowed }
    })
    expect(result).toEqual({ before: 0, pastes: 1, allowed: false })
  } finally {
    await app.close()
  }
})

test('Enter confirms a shortcut while its native layout lookup is pending', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const label = await page.evaluate(() => {
      window.store.openSetting()
      return window.translate('settingShortcuts')
    })
    await page.locator('.item-type-setting').getByText(label, { exact: true }).click()
    const row = page.locator('.preferences [data-setting^=app_newTab_]')
    await row.getByRole('button').first().click()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'keyboard', {
        configurable: true,
        value: {
          getLayoutMap: () => new Promise(resolve => {
            window.finishShortcutCaptureLayout = () => {
              delete navigator.keyboard
              resolve(new Map())
            }
          })
        }
      })
    })
    const input = row.getByRole('textbox')
    await input.press('Alt+ArrowLeft')
    await page.waitForFunction(() => !!window.finishShortcutCaptureLayout)
    await expect(input).toHaveValue('')
    await input.press('Enter')
    await page.evaluate(() => window.finishShortcutCaptureLayout())
    await expect(row.locator('.edit-shortcut-button')).toHaveText('alt+←')
  } finally {
    await app.close()
  }
})

test('an edited application shortcut opens a single tab from the terminal', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const label = await page.evaluate(() => {
      window.store.openSetting()
      return window.translate('settingShortcuts')
    })
    await page.locator('.item-type-setting').getByText(label, { exact: true }).click()
    const panel = page.locator('.preferences')
    const search = panel.getByRole('textbox')
    const row = panel.locator('[data-setting^=app_newTab_]')
    await search.fill(' ALT+Q ')
    await expect(panel.locator('.preferences-row')).toHaveCount(1)
    await row.getByRole('button').first().click()
    await row.getByRole('textbox').press('Alt+ArrowLeft')
    await expect(row.getByRole('textbox')).toHaveValue('alt+←')
    await row.getByRole('textbox').dispatchEvent('keydown', {
      key: 'Enter', code: 'NumpadEnter', location: 3, bubbles: true, cancelable: true
    })
    await expect(row).toHaveCount(0)
    await expect(panel.locator('.ant-empty')).toBeVisible()
    await search.fill('alt+←')
    await expect(row.locator('.edit-shortcut-button')).toHaveText('alt+←')
    await search.clear()
    await page.evaluate(() => window.store.addQuickCommand({
      id: 'owns-old-new-tab-binding', shortcut: 'alt+q', command: 'pwd'
    }))
    const reset = await page.evaluate(() => window.translate('resetAllToDefault'))
    await page.getByRole('button', { name: reset }).click()
    const conflict = await page.evaluate(() => window.translate('shortcutAlreadyExists'))
    await expect(page.getByText(conflict, { exact: true })).toBeVisible()
    await expect(row.locator('.edit-shortcut-button')).toHaveText('alt+←')
    const before = await page.evaluate(() => {
      window.store.hideSettingModal()
      return window.store.tabs.length
    })
    const terminal = page.locator('.session-current .xterm-helper-textarea')
    await page.evaluate(() => window.store.delQuickCommand({ id: 'owns-old-new-tab-binding' }))
    await terminal.press('Alt+q')
    expect(await page.evaluate(() => window.store.tabs.length)).toBe(before)
    await terminal.press('Alt+ArrowLeft')
    await expect.poll(() => page.evaluate(() => window.store.tabs.length)).toBe(before + 1)
  } finally {
    await app.close()
  }
})

test('an application shortcut takes precedence over file list navigation', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    const id = await activeTerminal(page)
    await page.evaluate(() => window.store.updateConfig({
      shortcuts: { app_newTab_shortcut: 'alt+enter', app_newTab_shortcutMac: 'alt+enter' }
    }))
    await page.locator('.session-current .term-sftp-tabs .fileManager').click()
    const list = page.locator('.session-current .sftp-local-section .sftp-table-content')
    await expect(list).toBeVisible()
    await page.evaluate(() => {
      const sftp = window.refs.get('sftp-' + window.store.activeTabId)
      window.fileListEnters = 0
      sftp.enter = () => { window.fileListEnters++ }
    })
    await list.click({ position: { x: 2, y: 2 } })
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => window.fileListEnters)).toBe(1)
    await page.keyboard.press('Alt+Enter')
    await expect.poll(() => page.evaluate(() => window.store.activeTabId)).not.toBe(id)
    expect(await page.evaluate(() => window.fileListEnters)).toBe(1)
  } finally {
    await app.close()
  }
})

test('Shift+Enter marks the new command before sending during a local interrupt', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    await page.evaluate(async () => {
      const { term, socket, attachAddon, startupQueue } = window.refs.get('term-' + window.store.activeTabId)
      term.focus()
      await startupQueue.waitForFirstPrompt(attachAddon, { acceptInitialData: true })
      window.submission = []
      socket.markInputBoundary = () => window.submission.push('boundary')
      socket.send = data => window.submission.push(data)
      attachAddon._interruptUntil = Date.now() + 5000
    })
    await page.keyboard.press('Shift+Enter')
    expect(await page.evaluate(() => window.submission)).toEqual(['boundary', '\n'])
  } finally {
    await app.close()
  }
})

test('terminal clear consumes its chord and Ctrl+C cancels transfers on a remapped layout', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    await page.evaluate(async () => {
      const { store, refs } = window
      const terminal = refs.get('term-' + store.activeTabId)
      // Let xterm answer ConPTY's startup queries before recording shortcut writes.
      terminal.term.focus()
      await terminal.startupQueue.waitForFirstPrompt(terminal.attachAddon, { acceptInitialData: true })
      store.updateConfig({ shortcuts: { terminal_clear_shortcut: 'ctrl+d', terminal_clear_shortcutMac: 'ctrl+d' } })
      window.shortcutWrites = []
      terminal.attachAddon._sendData = data => window.shortcutWrites.push(data)
      terminal.onClear = () => window.shortcutWrites.push('cleared')
      terminal.zmodemClient = { isActive: true, cancel: () => window.shortcutWrites.push('cancelled') }
    })
    await page.waitForFunction(() =>
      window.refs.get('term-' + window.store.activeTabId).props.config.shortcuts?.terminal_clear_shortcut === 'ctrl+d')
    const terminal = page.locator('.session-current .xterm-helper-textarea')
    await terminal.press('Control+d')
    await terminal.dispatchEvent('keydown', { key: 'c', code: 'KeyI', ctrlKey: true })
    expect(await page.evaluate(() => window.shortcutWrites)).toEqual(['cleared', 'cancelled'])
  } finally {
    await app.close()
  }
})

test('wheel shortcuts respect a remote surface that handles scrolling', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    // Ctrl+wheel without a physical key press is a Chromium trackpad pinch.
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.down(modifier)
    const events = await page.evaluate(mac => {
      const seen = []
      const canvas = document.createElement('canvas')
      document.body.appendChild(canvas)
      canvas.addEventListener('wheel', e => {
        seen.push('remote scroll')
        e.preventDefault()
      })
      window.store.zoom = () => seen.push('app zoom')
      window.store.zoomTerminal = () => seen.push('terminal zoom')
      canvas.dispatchEvent(new window.WheelEvent('wheel', {
        bubbles: true, cancelable: true, ctrlKey: !mac, metaKey: mac, deltaY: -1
      }))
      return seen
    }, process.platform === 'darwin')
    await page.keyboard.up(modifier)
    expect(events).toEqual(['remote scroll'])
  } finally {
    await app.close()
  }
})

test('uses the shipped Chinese labels for shortcut settings and the touch shortcut bar', async () => {
  const options = isolatedAppOptions(test.info().outputPath('profile'))
  options.env.LC_ALL = 'zh_CN.UTF-8'
  const app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    const shortcuts = await page.evaluate(() => {
      window.store.openSetting()
      return window.translate('settingShortcuts')
    })
    await page.locator('.item-type-setting').getByText(shortcuts, { exact: true }).click()
    for (const [action, label] of [
      ['zoominTerminal', '放大'], ['zoomoutTerminal', '缩小'], ['syncSftpPath', 'SFTP路径与终端同步']
    ]) {
      await page.locator('.preferences-tools input').fill(label)
      const row = page.locator(`[data-setting^=terminal_${action}_]`)
      await expect(row).toContainText(label)
      await expect(row.getByRole('button', { name: '编辑 · ' + label })).toBeVisible()
    }

    await page.evaluate(() => window.store.hideSettingModal())
    await page.setViewportSize({ width: 375, height: 800 })
    await page.waitForFunction(() => window.store.inActiveTerminal && window.visualViewport.width === 375)
    // Focusing the terminal sets the viewport baseline before the keyboard opens.
    await page.evaluate(() => {
      const { term } = window.refs.get('term-' + window.store.activeTabId)
      term.blur()
      term.focus()
      term.textarea.dispatchEvent(new window.PointerEvent('pointerdown', {
        bubbles: true, pointerType: 'touch', isPrimary: true
      }))
    })
    await page.setViewportSize({ width: 375, height: 560 })
    const edit = page.locator('.shortcut-bar').getByTitle('编辑')
    await expect(edit).toBeVisible()
    await edit.click()
    const editor = page.locator('.shortcut-edit-wrap')
    await expect(editor.getByText('Ctrl / Alt / Shift / Meta （可选）', { exact: true })).toBeVisible()
    await expect(editor.getByText('Ctrl / Alt / Shift / Meta / 按键 （可选）', { exact: true })).toBeVisible()
    await expect(editor.getByRole('button', { name: '+ 键盘快捷键', exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the footer can disable a trigger for just the current session', async () => {
  const app = await electron.launch(isolatedAppOptions(test.info().outputPath('profile')))
  try {
    const page = await app.firstWindow()
    await activeTerminal(page)
    await page.evaluate(() => {
      window.store.setTriggers([{
        name: 'Local test rule',
        id: 'test-rule',
        enabled: true,
        match: { value: 'never-match-this-test-rule' },
        action: { type: 'notify', value: 'Rule' }
      }])
    })
    await page.locator('.terminal-trigger-icon').click()
    const modal = page.getByRole('dialog').filter({ hasText: 'Local test rule' })
    await modal.getByRole('tab', { name: /This session/ }).click()
    const toggle = modal.getByRole('tabpanel').getByRole('switch').first()
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    expect(await page.evaluate(() => {
      const { store } = window
      return [store.triggers[0].enabled, store.currentTab.triggerOverrides['test-rule']]
    })).toEqual([true, false])
  } finally {
    await app.close()
  }
})
