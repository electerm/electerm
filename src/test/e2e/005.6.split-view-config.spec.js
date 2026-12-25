const { _electron: electron, test: it, expect } = require('@playwright/test')
const delay = require('./common/wait')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const fs = require('node:fs')
const { join } = require('node:path')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

it('should respect default split view setting when creating new tabs', async () => {
  const electronApp = await electron.launch(appOptions)
  const client = await electronApp.firstWindow()
  extendClient(client, electronApp)
  await delay(3500)

  // Check initial state (split view off by default)
  const terminalSection = client.locator('.session-current .term-wrap')
  const sftpSection = client.locator('.session-current .sftp-section')

  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeHidden()

  // Change default split view setting to true
  await client.evaluate(() => {
    window.store._config.sshSftpSplitView = true
  })
  await delay(500)

  // Create new tab
  await client.click('.tabs-add-btn')
  await delay(500)
  await client.click('.add-menu-wrap .context-item:has-text("New tab")')
  await client.click('.tabs .tabs-add-btn')
  await delay(1000)

  // New tab should open with split view enabled
  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeVisible()

  // Change setting back to false
  await client.evaluate(() => {
    window.store._config.sshSftpSplitView = false
  })
  await delay(500)

  // Create another new tab
  await client.click('.tabs-add-btn')
  await delay(500)
  await client.click('.add-menu-wrap .context-item:has-text("New tab")')
  await client.click('.tabs .tabs-add-btn')
  await delay(1000)

  // New tab should open with split view disabled
  await expect(terminalSection).toBeVisible()
  await expect(sftpSection).toBeHidden()

  await electronApp.close().catch(console.log)
})

it('copies terminal selections after saving a remote file in split view', async () => {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'sftp-'))
  const file = join(rootDir, 'sample.txt')
  fs.writeFileSync(file, 'original')
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store._config.copyWhenSelect = true
      store.addItem({
        id: 'split-ssh', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('split-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    await page.locator('.session-current .file-list.remote .sftp-item[title="sample.txt"]').dblclick()
    const editor = page.locator('.simple-editor-edit textarea')
    await expect(editor).toHaveValue('original')
    await editor.fill('edited')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor).toBeHidden()
    expect(fs.readFileSync(file, 'utf8')).toBe('edited')

    // Select the SSH fixture's greeting without overwriting the system clipboard.
    const copied = await page.evaluate(() => {
      const pane = window.refs.get('term-' + window.store.activeTabId)
      let text = ''
      pane.copyToClipboard = value => { text = value }
      pane.term.select(0, 0, 'Welcome'.length)
      return text
    })
    expect(copied).toBe('Welcome')
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

async function withSplitSession (run, extraFiles = []) {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'split-'))
  for (const name of ['remote.txt', 'remote1.txt', 'remote2.txt', ...extraFiles]) {
    fs.writeFileSync(join(rootDir, name), 'sample')
  }
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.setViewportSize({ width: 1280, height: 880 })
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store.addItem({
        id: 'layout-ssh', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('layout-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    const session = page.locator('.session-current')
    const local = session.locator('.sftp-local-section')
    const remote = session.locator('.sftp-remote-section')
    const terminal = session.locator('.term-wrap').first()
    const divider = session.locator('.session-divider')
    const menu = page.locator('.session-split-options:visible')
    await expect(remote).toBeVisible()
    await expect(local).toBeVisible()
    await expect(terminal).toBeVisible()
    await expect(remote.locator('.sftp-item[title="remote.txt"]')).toBeVisible()
    await run({ page, session, local, remote, terminal, divider, menu })
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
}

it('searches the focused file list with an IME and leaves terminal search independent', async () => {
  await withSplitSession(async ({ page, session, local, remote, terminal }) => {
    const remoteInput = remote.locator('.sftp-keyword-bar input')
    const localInput = local.locator('.sftp-keyword-bar input')
    const find = () => page.keyboard.press('ControlOrMeta+f')
    await remote.locator('.sftp-item[title="remote.txt"]').click()
    await local.hover()
    await find()
    await expect(remoteInput).toBeFocused()
    await expect(session.locator('.term-search-wrap')).toBeHidden()
    await page.evaluate(() => window.store.focus())
    await expect(remoteInput).toBeFocused()

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'baogao', selectionStart: 6, selectionEnd: 6 })
    await expect(remoteInput).toHaveValue('baogao')
    await expect(remote.locator('.real-file-item')).toHaveCount(4)
    await cdp.send('Input.insertText', { text: '报告' })
    await expect(remote.locator('.real-file-item')).toHaveCount(1)
    await expect(remote.locator('.sftp-item[title="报告.pdf"]')).toBeVisible()

    await local.locator('.sftp-title input').focus()
    await find()
    await expect(localInput).toBeFocused()
    await page.keyboard.type('Doc')
    await expect(local.locator('.sftp-item[title="Documents"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(localInput).toBeHidden()
    await expect(remoteInput).toHaveValue('报告')

    await remote.locator('.sftp-panel-title').click()
    await find()
    await expect(remoteInput).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(remoteInput).toBeHidden()
    await expect(remote.locator('.real-file-item')).toHaveCount(4)

    await terminal.locator('.xterm-helper-textarea').focus()
    await find()
    await expect(session.locator('.term-search-wrap input')).toBeFocused()
    await expect(remoteInput).toBeHidden()
  }, ['报告.pdf'])
})

it('cancels a pending click-to-rename when Find takes focus', async () => {
  await withSplitSession(async ({ page, remote }) => {
    const row = remote.locator('.sftp-item[title="remote.txt"]')
    await row.click()
    await expect(row).toHaveClass(/selected/)
    await row.click()
    await page.keyboard.press('ControlOrMeta+f')
    const input = remote.locator('.sftp-keyword-bar input')
    await expect(input).toBeFocused()
    // The second single click arms a rename after the double-click interval.
    await delay(700)
    await expect(input).toBeFocused()
    await expect(row).toHaveClass(/selected/)
  })
})

it('keeps a filter entered while the first listing is loading', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    const session = page.locator('.session-current')
    await session.locator('.fileManager.type-tab').click()
    await expect(session.locator('.sftp-item[title="Documents"]')).toBeVisible()
    const tabId = await page.evaluate(() => {
      const read = window.fs.readdirStatAsync
      const pending = new Promise(resolve => { window.releaseListing = resolve })
      window.fs.readdirStatAsync = async path => {
        await pending
        return read(path)
      }
      return window.store.addTab()
    })
    await page.waitForFunction(id => window.store.activeTabId === id, tabId)
    await session.locator('.fileManager.type-tab').click()
    await expect(session.locator('.sftp-section .ant-spin-spinning')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+f')
    const filter = session.locator('.sftp-keyword-bar input')
    await expect(filter).toBeFocused()
    await page.keyboard.type('Doc')
    await page.evaluate(() => window.releaseListing())
    await expect(session.locator('.sftp-item[title="Documents"]')).toBeVisible()
    await expect(filter).toHaveValue('Doc')
    await expect(filter).toBeFocused()
  } finally {
    await app.close()
  }
})

it('routes search to the terminal after opening split view from the file manager', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    const session = page.locator('.session-current')
    await session.locator('.fileManager.type-tab').click()
    await expect(session.locator('.sftp-section')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+f')
    await expect(session.locator('.sftp-keyword-bar input')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(session.locator('.sftp-keyword-bar')).toBeHidden()
    await session.locator('.split-view-toggle').click()
    await expect(session.locator('.session-divider')).toBeVisible()
    const terminalInput = session.locator('.xterm-helper-textarea')
    await terminalInput.focus()
    await expect(terminalInput).toBeFocused()
    await page.keyboard.press('ControlOrMeta+f')
    await expect(session.locator('.term-search-wrap input')).toBeFocused()
  } finally {
    await app.close()
  }
})

it('switches split positions without replacing the SSH terminal and restores the layout', async () => {
  await withSplitSession(async ({ page, session, local, remote, terminal, divider, menu }) => {
    const original = await terminal.elementHandle()
    await session.locator('.session-more-toggle').click()
    for (const [position, axis, sign] of [['left', 'x', -1], ['bottom', 'y', 1], ['top', 'y', -1], ['right', 'x', 1]]) {
      await menu.locator('.split-preview.' + position).click()
      await expect.poll(async () => {
        const term = await terminal.boundingBox()
        const files = await remote.boundingBox()
        return Math.sign(term[axis] - files[axis])
      }).toBe(sign)
      await expect.poll(() => remote.evaluate(el => {
        const wrap = el.closest('.sftp-wrap').getBoundingClientRect()
        return Math.abs(wrap.right - el.getBoundingClientRect().right)
      })).toBeLessThan(1)
    }
    expect(await original.evaluate(el => el.isConnected)).toBe(true)
    await menu.getByRole('checkbox').check()
    await expect(local).toBeHidden()
    await expect(remote).toBeVisible()
    await session.locator('.session-more-toggle').click()
    const input = terminal.locator('.xterm-helper-textarea')
    await input.focus()
    await expect(input).toBeFocused()
    const rect = await divider.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width / 2 + 48, rect.y + rect.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await divider.boundingBox()).x).toBeCloseTo(rect.x + 48, 0)

    await expect(input).toBeFocused()
    const firstTab = await page.evaluate(() => window.store.activeTabId)
    await page.evaluate(() => window.store.onSelectBookmark('layout-ssh'))
    await page.waitForFunction(id => window.store.activeTabId !== id, firstTab)
    await expect(remote).toBeVisible()
    await expect(local).toBeHidden()
    await expect.poll(async () => (await divider.boundingBox()).x).toBeCloseTo(rect.x + 48, 0)
    expect((await terminal.boundingBox()).x).toBeGreaterThan((await remote.boundingBox()).x)

    await session.locator('.session-more-toggle').click()
    await menu.getByRole('checkbox').uncheck()
    await expect(local).toBeVisible()
    await menu.getByText('Auto', { exact: true }).click()
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal')
    await page.setViewportSize({ width: 1500, height: 720 })
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical')
  })
})

it('drops the hidden local selection and sends shortcuts to remote files', async () => {
  await withSplitSession(async ({ page, session, local, remote, menu }) => {
    const folder = local.locator('.sftp-item[title="Documents"]')
    await folder.click()
    await expect(folder).toHaveClass(/selected/)
    await session.locator('.session-more-toggle').click()
    await menu.getByRole('checkbox').check()
    await expect(local).toBeHidden()
    await session.locator('.session-more-toggle').click()
    await page.evaluate(() => {
      const pane = window.refs.get('sftp-' + window.store.activeTabId)
      pane.confirmDelete = async () => {
        window.deleteAttempted = true
        return false
      }
      pane.remoteDom.onCopy = files => { window.copied = files.map(f => f.name) }
    })
    await page.keyboard.press('Delete')
    expect(await page.evaluate(() => !!window.deleteAttempted)).toBe(false)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    expect(await page.evaluate(() => window.copied.sort())).toEqual(['remote.txt', 'remote1.txt', 'remote2.txt'])
    await page.keyboard.type('rem')
    await expect(remote.locator('.sftp-keyword-bar input')).toHaveValue('rem')
  })
})

it('routes stacked divider arrow keys to resizing without selecting files', async () => {
  await withSplitSession(async ({ page, session, divider, menu }) => {
    for (const position of ['top', 'bottom']) {
      await session.locator('.session-more-toggle').click()
      await menu.locator('.split-preview.' + position).click()
      await session.locator('.session-more-toggle').click()
      const start = (await divider.boundingBox()).y
      await divider.focus()
      await page.keyboard.press('ArrowDown')
      await expect.poll(async () => (await divider.boundingBox()).y).toBeGreaterThan(start)
      await page.keyboard.press('ArrowUp')
      await expect.poll(async () => (await divider.boundingBox()).y).toBeCloseTo(start, 0)
      await expect(session.locator('.sftp-item.selected')).toHaveCount(0)
    }
  })
})

it('keeps file rows visible after dragging and restoring a stacked split', async () => {
  await withSplitSession(async ({ page, session, divider, remote, menu }) => {
    await page.setViewportSize({ width: 1500, height: 720 })
    await session.locator('.session-more-toggle').click()
    await menu.locator('.split-preview.top').click()
    await session.locator('.session-more-toggle').click()
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal')
    const rect = await divider.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width / 2, 710, { steps: 5 })
    await page.mouse.up()
    const listHeight = () => remote.locator('.sftp-table-content').evaluate(el => el.clientHeight)
    await expect.poll(async () => (await divider.boundingBox()).y).toBeGreaterThan(rect.y)
    await expect.poll(listHeight).toBeGreaterThanOrEqual(72)
    await expect(remote.locator('.sftp-item[title="remote.txt"]')).toBeInViewport()
    const rows = remote.locator('.real-file-item')
    await rows.nth(1).click()
    await page.keyboard.press('ArrowDown')
    await expect(rows.last()).toHaveClass(/selected/)
    await page.keyboard.type('r')
    await expect(remote.locator('.sftp-keyword-bar input')).toHaveValue('r')
    await expect(rows.last()).toBeInViewport({ ratio: 0.95 })

    // A saved split from a taller window may exceed the current limit.
    const previous = await page.evaluate(() => {
      const id = window.store.activeTabId
      window.localStorage.setItem('session.splitView', JSON.stringify({ position: 'bottom', size: 80 }))
      window.store.onSelectBookmark('layout-ssh')
      return id
    })
    await page.waitForFunction(id => window.store.activeTabId !== id, previous)
    await expect(remote.locator('.sftp-item[title="remote.txt"]')).toBeVisible()
    await expect.poll(listHeight).toBeGreaterThanOrEqual(72)
    await page.setViewportSize({ width: 960, height: 360 })
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical')
    await expect.poll(listHeight).toBeGreaterThanOrEqual(72)
    const name = remote.locator('.real-file-item .shi-name').first()
    await expect.poll(async () => (await name.boundingBox()).width).toBeGreaterThan(60)

    // Restoring 80% must leave room for filenames even as the automatic
    // layout crosses the height threshold and stays side by side.
    await page.evaluate(() => window.store.setConfig({ language: 'zh_cn' }))
    await session.locator('.session-more-toggle').click()
    await menu.getByText('自动', { exact: true }).click()
    await page.setViewportSize({ width: 960, height: 500 })
    await expect.poll(async () => (await remote.boundingBox()).height).toBeGreaterThan(300)
    await expect.poll(async () => (await name.boundingBox()).width).toBeGreaterThan(60)
    await menu.locator('.split-preview.bottom').click()
    await session.locator('.session-more-toggle').click()

    await page.setViewportSize({ width: 1500, height: 720 })
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal')
    const before = (await divider.boundingBox()).y
    await divider.press('ArrowDown')
    await expect.poll(async () => (await divider.boundingBox()).y).toBeGreaterThan(before)
  })
})

it('keeps FTP results reachable with Find open in short grid cells', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.setViewportSize({ width: 1280, height: 720 })
    await expect(page.locator('.session-current .xterm-helper-textarea')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+f')
    const terminalSearch = page.locator('.session-current .term-search-wrap input')
    await expect(terminalSearch).toBeFocused()
    const id = await page.evaluate(() => {
      window.store.setLayout('r3', false)
      // Only the local list is needed, so leave the remote host unset.
      return window.store.addTab({ type: 'ftp', title: 'FTP' })
    })
    const section = page.locator(`.session-${id} .sftp-local-section`)
    await expect(section).toBeVisible()
    await expect(section.locator('.sftp-title input')).not.toHaveValue('')
    await page.keyboard.press('ControlOrMeta+f')
    const filter = section.locator('.sftp-keyword-bar input')
    await expect(filter).toBeFocused()
    await expect(terminalSearch).toBeHidden()
    await page.keyboard.type('Doc')
    await expect.poll(() => section.locator('.sftp-table-content').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(72)
    const match = section.locator('.sftp-item[title="Documents"]')
    await match.scrollIntoViewIfNeeded()
    await expect(match).toBeInViewport({ ratio: 0.95 })
    await page.keyboard.press('Alt+1')
    await expect(terminalSearch).toBeVisible()
  } finally {
    await app.close()
  }
})

it('keeps file rows reachable in short multi-session grids', async () => {
  await withSplitSession(async ({ page, session, menu, divider, remote }) => {
    await session.locator('.session-more-toggle').click()
    await menu.locator('.split-preview.top').click()
    await session.locator('.session-more-toggle').click()
    await page.setViewportSize({ width: 1280, height: 600 })
    await page.evaluate(() => window.store.setLayout('r3'))
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical')
    await expect(remote).toHaveCSS('overflow-y', 'auto')
    await expect.poll(() => remote.locator('.sftp-table-content').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(72)
    const rows = remote.locator('.real-file-item')
    const file = rows.first()
    await file.click({ timeout: 5000 })
    await expect(file).toBeInViewport()
    await expect(file).toHaveClass(/selected/)

    // Keep the keyboard selection visible as the outer section shrinks.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(rows.last()).toHaveClass(/selected/)
    await page.setViewportSize({ width: 1280, height: 432 })
    await expect.poll(async () => (await remote.boundingBox()).height).toBeLessThan(72)
    await expect(rows.last()).toBeInViewport({ ratio: 0.95 })
    for (const index of [0, 1, 2, 0, 1]) {
      await page.keyboard.press('ArrowDown')
      const selected = rows.nth(index)
      await expect(selected).toHaveClass(/selected/)
      await expect(selected).toBeInViewport({ ratio: 0.95 })
    }
    await page.keyboard.type('r')
    await expect(remote.locator('.sftp-keyword-bar input')).toHaveValue('r')
    await expect(rows.nth(1)).toBeInViewport({ ratio: 0.95 })

    // With explicit Find, the caret takes priority over the selected row.
    await page.keyboard.press('ControlOrMeta+f')
    const filter = remote.locator('.sftp-keyword-bar input')
    await expect(filter).toBeFocused()
    await page.keyboard.type('rem')
    await expect(filter).toHaveValue('rem')
    await expect(filter).toBeInViewport({ ratio: 0.95 })
  })
})

it('resizes adjacent SFTP columns without sorting or selecting files', async () => {
  await withSplitSession(async ({ page, remote }) => {
    const header = remote.locator('.sftp-file-table-header')
    const handle = header.getByRole('separator').first()
    const widths = () => header.locator('.sftp-header-item').evaluateAll(items =>
      items.map(item => item.getBoundingClientRect().width))
    const before = await widths()
    const sorting = () => header.locator('.is-sorting').evaluateAll(items => items.map(el => el.className))
    const order = await sorting()
    const box = await handle.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    // Simulate losing capture and releasing the mouse outside the renderer.
    await handle.evaluate(el => {
      el.addEventListener('gotpointercapture', event => {
        el.releasePointerCapture(event.pointerId)
      }, { once: true })
      window.addEventListener('pointerup', event => event.stopImmediatePropagation(), {
        capture: true, once: true
      })
    })
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 40, y + 75, { steps: 5 })
    await page.mouse.up()
    await page.mouse.move(x, y)
    await expect(handle).not.toHaveClass(/dragging/)
    await expect.poll(async () => (await widths())[0]).toBeCloseTo(before[0] + 40, 0)
    const after = await widths()
    expect(after[1]).toBeCloseTo(before[1] - 40, 0)
    expect(after.slice(2)).toEqual(before.slice(2))
    const cell = remote.locator('.real-file-item .shi-name').first()
    await expect.poll(() => cell.evaluate(el => el.style.flexBasis)).toEqual(
      await header.locator('.shi-name').evaluate(el => el.style.flexBasis)
    )
    await handle.press('ArrowLeft')
    await expect.poll(async () => (await widths())[0]).toBeLessThan(after[0])
    await handle.press('ArrowDown')
    await expect(remote.locator('.sftp-item.selected')).toHaveCount(0)
    expect(await sorting()).toEqual(order)

    // At the 2% minimum, a column can be narrower than its normal padding.
    await page.setViewportSize({ width: 860, height: 800 })
    await expect.poll(async () => (await header.boundingBox()).width).toBeLessThan(500)
    const other = header.getByRole('separator').nth(1)
    const otherX = (await other.boundingBox()).x
    const grip = await handle.boundingBox()
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(5, grip.y + grip.height / 2)
    await page.mouse.up()
    await expect(handle).toHaveAttribute('aria-valuenow', '2')
    expect((await other.boundingBox()).x).toBeCloseTo(otherX, 0)
    for (const row of [header, remote.locator('.real-file-item .file-props-div').first()]) {
      const column = await row.locator('.shi-name').boundingBox()
      expect(column.width).toBeCloseTo((await row.boundingBox()).width * 0.02, 0)
    }
  })
})
