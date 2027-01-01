const { _electron: electron, test, expect } = require('@playwright/test')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const appOptions = require('./common/app-options')

test.setTimeout(90000)

test('the tab strip previews a reorder and accepts drops past the last title', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const ids = await page.evaluate(() => {
      const { store } = window
      return [store.activeTabId, store.addTab({ title: 'Two' }), store.addTab({ title: 'A longer tab title' })]
    })
    const strip = page.locator('.v1 .tabs-inner')
    const tabs = strip.locator('.tab')
    const order = () => tabs.evaluateAll(nodes => nodes.map(node => node.dataset.id))
    await expect.poll(order).toEqual(ids)
    const first = await tabs.first().boundingBox()
    const last = await tabs.last().boundingBox()
    const y = first.y + first.height / 2
    const x = last.x + last.width + 10
    await page.mouse.move(first.x + 15, y)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 12 })
    await expect(strip.locator('.tabs-row')).toHaveAttribute('data-preview', '3')
    await expect.poll(async () => Math.round((await tabs.nth(1).boundingBox()).x)).toBe(Math.round(first.x))
    expect(await order()).toEqual(ids)
    await page.mouse.up()
    await expect.poll(order).toEqual([ids[1], ids[2], ids[0]])
    await expect(strip.locator('[data-preview], [data-dragging]')).toHaveCount(0)
    expect(await tabs.evaluateAll(nodes => nodes.every(el => !el.style.transform))).toBe(true)

    // After the animation the element under the finger is the dragged
    // tab itself. Releasing must still commit the previewed position.
    const next = await tabs.nth(1).boundingBox()
    const touch = (type, x) => tabs.first().evaluate((el, { type, x, y }) => {
      const finger = new window.Touch({ identifier: 1, target: el, clientX: x, clientY: y })
      el.dispatchEvent(new window.TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: type === 'touchend' ? [] : [finger],
        changedTouches: [finger]
      }))
    }, { type, x, y })
    const releaseX = next.x + next.width - 10
    await touch('touchstart', first.x + 15)
    await expect(tabs.first()).toHaveClass(/touch-held/)
    await touch('touchmove', releaseX)
    await expect.poll(async () => Math.round((await tabs.nth(1).boundingBox()).x)).toBe(Math.round(first.x))
    await touch('touchend', releaseX)
    await expect.poll(order).toEqual([ids[2], ids[1], ids[0]])

    // The second title is pinned but still follows the first in storage.
    // A pin arriving from another pane belongs after the existing pin.
    await page.evaluate(([moved, pinned]) => {
      const { store } = window
      store.setLayout('r2', false)
      store.updateTab(moved, { batch: 1, isPinned: true })
      store.pinTab(pinned)
      store.fixActiveTabIds(2)
    }, ids)
    await expect.poll(order).toEqual([ids[1], ids[2]])
    await page.locator('.v2 .tab').dragTo(tabs.last(), { targetPosition: { x: 95, y: 15 } })
    await expect.poll(order).toEqual([ids[1], ids[0], ids[2]])
    expect(await page.evaluate(() => performance.getEntriesByType('resource')
      .some(entry => /\/(tab|terminal)-move-/.test(entry.name)))).toBe(false)
  } finally {
    await app.close()
  }
})

test('a fresh window honors --init-folder even with session restore enabled', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.watchbookmarks && window.store.configLoaded)
    await first.evaluate(async () => {
      window.store.setConfig({ restoreSessionOnStart: true, initDefaultTabOnStart: true })
      await window.et.flushConfig()
    })
    const folder = appOptions.env.DATA_PATH
    const opened = app.waitForEvent('window')
    const child = spawn(require('electron'), [...appOptions.args, '--new-window', '--init-folder', folder], {
      env: { ...appOptions.env, NODE_TEST: '' }, stdio: 'ignore', windowsHide: true
    })
    const [second, [code]] = await Promise.all([opened, once(child, 'exit')])
    expect(code).toBe(0)
    await expect(second.locator('.session-current .xterm').first()).toBeVisible()
    expect(await second.evaluate(() => [window.store.config.restoreSessionOnStart, window.initFolder])).toEqual([true, folder])
    expect(await first.evaluate(() => window.initFolder)).toBeFalsy()
  } finally {
    await app.close()
  }
})

test('the Electerm menu opens a window and Ctrl/Cmd+N still creates a bookmark', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded)
    const label = await first.evaluate(() => window.translate('newWindow'))
    await first.locator('.menu-control').click()
    const opened = app.waitForEvent('window')
    await first.locator('.system-menu-panel .context-item').getByText(label, { exact: true }).click()
    const second = await opened
    await expect(first.locator('.menu-control')).toHaveAttribute('aria-expanded', 'false')
    await expect(second.locator('.session-current .xterm').first()).toBeVisible()
    await second.keyboard.press('ControlOrMeta+n')
    await expect(second.locator('#ssh-form_host')).toBeVisible()
    expect(app.windows()).toHaveLength(2)
  } finally {
    await app.close()
  }
})

test('cancelling a web tab move keeps the original webview', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const id = await page.evaluate(() => window.store.addTab({
      type: 'web', title: 'Web page', url: window.location.origin + '/favicon.ico'
    }))
    const view = await page.locator('.session-current webview').elementHandle()
    expect(await view.getAttribute('allowpopups')).toBe('true')
    const move = page.evaluate(id => window.store.moveTabToNewWindow(id), id)
    const dialog = page.locator('dialog.custom-modal-wrap')
    await expect(dialog).toContainText('Unsaved changes')
    await dialog.locator('.custom-modal-cancel-btn').click()
    expect(await move).toBe(false)
    expect(await view.evaluate(el => el.isConnected)).toBe(true)
    // Playwright also lists the guest webview as a page.
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  } finally {
    await app.close()
  }
})

test('dragging a tab between windows and then detaching keeps the running shell', async () => {
  const app = await electron.launch(appOptions)
  try {
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const id = await first.evaluate(() => window.store.addTab({
      title: 'Moving shell',
      type: 'local',
      execMac: '/bin/bash',
      execLinux: '/bin/sh',
      execWindows: 'System32\\cmd.exe',
      execWindowsArgs: ['/d']
    }))
    const tab = `.v1 .tab[data-id="${id}"]`
    const output = page => page.evaluate(tabId => window.store.mcpGetTerminalOutput({ tabId }).output, id)
    const send = (page, command) => page.evaluate(({ id, command }) => {
      window.refs.get('term-' + id).attachAddon.sendToServer(command + '\r')
    }, { id, command })
    const windows = process.platform === 'win32'
    const checkShell = async (page, stage) => {
      await page.waitForFunction(id => {
        const pane = window.refs?.get('term-' + id)
        return window.store?.activeTabId === id && pane?.attachAddon && pane.socket?.attached
      }, id)
      // The expanded value only exists in the original shell. Each new
      // command distinguishes live output from the restored screen.
      await send(page, `echo ${stage}-${windows ? '%MOVE_TEST%' : '$MOVE_TEST'}`)
      await expect.poll(() => output(page)).toContain(stage + '-retained')
    }
    const dragStart = page => page.locator(tab).evaluateHandle(el => {
      const dataTransfer = new window.DataTransfer()
      el.dispatchEvent(new window.DragEvent('dragstart', { bubbles: true, dataTransfer }))
      return { el, dataTransfer }
    })
    const dragEnd = (drag, effect) => drag.evaluate(({ el, dataTransfer }, effect) => {
      // Chromium ignores the dropEffect setter on a constructed transfer.
      // Supply the result the OS reports for this particular drag.
      Object.defineProperty(dataTransfer, 'dropEffect', { value: effect })
      el.dispatchEvent(new window.DragEvent('dragend', {
        bubbles: true,
        dataTransfer,
        screenX: window.screenX + window.outerWidth + 100,
        screenY: window.screenY + 100
      }))
    }, effect)
    const closeSource = async page => {
      await expect(page.locator(tab)).toHaveCount(0, { timeout: 15000 })
      const closed = page.waitForEvent('close')
      await page.evaluate(() => { window.pre.runGlobalAsync('closeApp', 'exit') })
      await closed
    }

    await first.waitForFunction(id => {
      const pane = window.refs?.get('term-' + id)
      return pane?.attachAddon?.hasReceivedInitialData && !pane.startupQueue.running
    }, id)
    await send(first, (windows ? 'set ' : '') + 'MOVE_TEST=retained')
    await checkShell(first, 'before')
    const remaining = await first.evaluate(id => {
      const { store } = window
      store.setLayout('c2', false)
      const other = store.tabs.find(t => t.id !== id)
      other.batch = 1
      store.fixActiveTabIds(2)
      store.updateTab(id, { password: 'private-drag-value', keepaliveEnabled: true, mcpStatus: 'done' })
      window.refs.get('term-' + id).setKeepalive(true)
      window.refs.get('term-' + id).syncTermInfo({ saveTerminalLogToFile: true, logFileName: 'move.log' })
      return other.id
    }, id)
    const opened = app.waitForEvent('window')
    await first.evaluate(() => window.pre.runGlobalAsync('newWindow'))
    const second = await opened
    await second.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const anchor = await second.evaluate(() => window.store.activeTabId)
    await second.waitForFunction(id => window.refs?.get('term-' + id)?.term, anchor)
    // A real drag starts in the foreground window. Merely focusing an
    // xterm element in the background won't route native keystrokes to it.
    const sourceWindow = await app.browserWindow(first)
    const targetWindow = await app.browserWindow(second)
    await sourceWindow.evaluate(win => win.focus())
    await expect.poll(() => sourceWindow.evaluate(win => win.isFocused())).toBe(true)
    const drag = await dragStart(first)
    const payload = await drag.evaluate(({ dataTransfer }, id) => {
      const entries = dataTransfer.types.map(type => [type, dataTransfer.getData(type)])
      const { attachToken } = window.refs.get('term-' + id).sessionEndpoint
      if (JSON.stringify(entries).includes(attachToken)) throw new Error('Drag exposed session token')
      return entries
    }, id)
    expect(JSON.stringify(payload)).not.toMatch(/private-drag-value|attachToken|before-retained/)
    // Hold the new port's open message after claim. At this point the
    // terminal is in the destination's list but cannot accept commands.
    await second.evaluate(id => {
      // Focus and renderer activation can request a fit while xterm is
      // still writing the original screen. Only fit after replay finishes.
      const proto = Object.getPrototypeOf(window.refs.get('term-' + window.store.activeTabId).term)
      const write = proto.write
      proto.write = function (data, done) {
        if (this.parent?.props.tab.id !== id) return write.call(this, data, done)
        proto.write = write
        const pane = this.parent
        // The Info panel reads these values on mount, even if the
        // destination is still restoring a large screen.
        window.logDuringMove = [pane.state.saveTerminalLogToFile, pane.state.logFileName]
        const fit = pane.fitAddon.fit.bind(pane.fitAddon)
        let replaying = true
        window.moveFits = []
        pane.fitAddon.fit = () => {
          window.moveFits.push(replaying ? 'during' : 'after')
          return fit()
        }
        write.call(this, data, () => {
          replaying = false
          done?.()
        })
        pane.fitAndRefresh()
      }
      const open = window.et.openSessionSocket
      window.et.openSessionSocket = (session, ...args) => {
        const socket = open(session, ...args)
        if (session.pid !== id || socket.route !== 'terminals') return socket
        window.et.openSessionSocket = open
        const messages = []
        const receive = socket.receive
        socket.receive = data => messages.push(data)
        window.openMovedPort = () => {
          socket.receive = receive
          for (const message of messages) socket.receive(message)
        }
        return socket
      }
    }, id)
    await second.locator(`.v1 .tab[data-id="${anchor}"]`).evaluate((el, payload) => {
      const dataTransfer = new window.DataTransfer()
      for (const [type, value] of payload) dataTransfer.setData(type, value)
      const clientX = el.getBoundingClientRect().left + 2
      for (const type of ['dragover', 'drop']) {
        el.dispatchEvent(new window.DragEvent(type, { bubbles: true, cancelable: true, clientX, dataTransfer }))
      }
    }, payload)
    await dragEnd(drag, 'move')
    await expect(first.locator(tab)).toHaveCount(0)
    await second.waitForFunction(() => window.openMovedPort)
    expect(await second.evaluate(() => window.logDuringMove)).toEqual([true, 'move.log'])
    await expect.poll(() => targetWindow.evaluate(win => win.isFocused())).toBe(true)
    await expect(second.evaluate(tabId =>
      window.store.mcpSetTerminalKeepalive({ tabId, enabled: false }), id)).rejects.toThrow(/tab is moving/)
    const heartbeat = second.locator('.session-current .keepalive-icon')
    await heartbeat.dispatchEvent('click')
    await expect(heartbeat).toHaveClass(/active/)
    expect(await second.evaluate(() => {
      const { store } = window
      const cmd = 'echo before-attach'
      store.addQuickCommand({ id: 'waiting', name: 'waiting', command: cmd })
      store.runCmdFromHistory(cmd)
      store.runQuickCommandItem('waiting')
      const counted = store.currentQuickCommands.find(q => q.id === 'waiting').clickCount
      window.openMovedPort()
      return [store.terminalCommandHistory.some(entry => entry.cmd === cmd), !!counted]
    })).toEqual([false, false])
    expect(await first.evaluate(() => {
      const { activeTabId0, activeTabId1, activeTabId, currentLayoutBatch } = window.store
      return [activeTabId0, activeTabId1, activeTabId, currentLayoutBatch]
    })).toEqual(['', remaining, remaining, 1])
    await closeSource(first)
    expect(app.windows()).toHaveLength(1)
    expect(await second.evaluate(() => window.store.tabs.map(t => t.id))).toEqual([id, anchor])
    expect(await second.evaluate(() => window.store.tabs[0].mcpStatus)).toBeFalsy()
    await checkShell(second, 'moved')
    await expect.poll(() => second.evaluate(() => window.moveFits)).toContain('after')
    expect(await second.evaluate(() => window.moveFits)).not.toContain('during')
    expect(await output(second)).toContain('before-retained')
    expect(await second.evaluate(id => window.refs.get('term-' + id).getKeepalive(), id)).toBe(true)
    await heartbeat.click()
    await expect(heartbeat).not.toHaveClass(/active/)

    const detachedWindow = app.waitForEvent('window')
    await dragEnd(await dragStart(second), 'none')
    const detached = await detachedWindow
    await closeSource(second)
    expect(app.windows()).toHaveLength(1)
    await checkShell(detached, 'detached')
    expect(await output(detached)).toContain('moved-retained')
    await expect(detached.locator('.v1 .tab')).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('windows own their tabs and bounds, and dragging a tab outside opens a new window', async () => {
  let app
  try {
    app = await electron.launch(appOptions)
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    const firstWindowId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].id)

    const secondWindow = app.waitForEvent('window')
    const label = await first.evaluate(() => window.translate('newWindow'))
    const accelerator = await app.evaluate(({ Menu }, label) => {
      const menu = Menu.getApplicationMenu().items.find(item => item.role === 'window')
      const item = menu?.submenu.items.find(item => item.label.toLowerCase() === label.toLowerCase())
      if (!item) {
        throw new Error('New Window is missing from the Window menu')
      }
      item.click()
      return item.accelerator
    }, label)
    expect(accelerator).toBeFalsy()
    const second = await secondWindow
    await second.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    expect(app.windows()).toHaveLength(2)

    await first.evaluate(() => {
      const { store } = window
      store.updateTab(store.activeTabId, { title: 'first-window-tab' })
    })
    await second.evaluate(() => {
      const { store } = window
      store.updateTab(store.activeTabId, { title: 'second-window-tab' })
      store.addTab({ title: 'second-only-tab' })
    })
    await expect(first.locator('.v1 .tab')).toHaveCount(1)
    await expect(second.locator('.v1 .tab')).toHaveCount(2)
    expect(await first.evaluate(() => window.store.tabs.some(tab => tab.title === 'second-only-tab'))).toBe(false)
    expect(await second.evaluate(() => window.store.tabs.some(tab => tab.title === 'first-window-tab'))).toBe(false)

    await app.evaluate(({ BrowserWindow }, id) => {
      const windows = BrowserWindow.getAllWindows()
      const firstWin = windows.find(win => win.id === id)
      const secondWin = windows.find(win => win.id !== id)
      firstWin.setBounds({ x: 60, y: 50, width: 1000, height: 700 })
      secondWin.setBounds({ x: 120, y: 90, width: 940, height: 660 })
    }, firstWindowId)
    // Query the same native bounds we set. On Windows, outerWidth includes
    // extra frame pixels and setBounds can round by one DIP at fractional DPI.
    const bounds = () => app.evaluate(({ BrowserWindow }, id) => {
      const windows = BrowserWindow.getAllWindows()
      return [windows.find(win => win.id === id), windows.find(win => win.id !== id)]
        .map(win => win.getBounds())
    }, firstWindowId)
    await expect.poll(async () => {
      const [a, b] = await bounds()
      return Math.max(Math.abs(a.width - 1000), Math.abs(a.height - 700),
        Math.abs(b.width - 940), Math.abs(b.height - 660))
    }).toBeLessThanOrEqual(1)

    const secondClosed = second.waitForEvent('close')
    await second.evaluate(() => {
      window.pre.runGlobalAsync('closeApp', 'exit')
    })
    await secondClosed
    expect(app.windows()).toHaveLength(1)
    await expect(first.locator('.session-current .xterm').first()).toBeVisible()

    const movedTitle = 'detach-me'
    await first.evaluate(title => {
      window.store.addTab({ title })
    }, movedTitle)
    await expect(first.locator('.v1 .tab')).toHaveCount(2)
    const detachedWindow = app.waitForEvent('window')
    await first.locator('.v1 .tab').filter({ hasText: movedTitle }).evaluate(el => {
      const dataTransfer = new window.DataTransfer()
      dataTransfer.dropEffect = 'none'
      el.dispatchEvent(new window.DragEvent('dragend', {
        bubbles: true,
        dataTransfer,
        screenX: window.screenX + window.outerWidth + 100,
        screenY: window.screenY + 100
      }))
    })
    const detached = await detachedWindow
    await detached.waitForFunction(() => window.store?.configLoaded && window.store.tabs.length)
    await expect(first.locator('.v1 .tab')).toHaveCount(1)
    await expect(detached.locator('.v1 .tab')).toHaveCount(1)
    await expect(detached.locator('.v1 .tab').first()).toContainText(movedTitle)
    expect(await detached.evaluate(() => window.store.tabs.length)).toBe(1)
    if (process.platform === 'win32') {
      const [, initial] = await bounds()
      await app.evaluate(({ BrowserWindow }, id) => {
        BrowserWindow.getAllWindows().find(win => win.id !== id).minimize()
      }, firstWindowId)
      await expect.poll(() => first.evaluate(async () => {
        const record = await window.pre.runGlobalAsync('dbAction', 'lastStates', 'findOne', { _id: 'windowSize:1' })
        return record?.value?.normalBounds
      })).toEqual(initial)
    }
  } finally {
    if (app) {
      await app.close()
    }
  }
})
