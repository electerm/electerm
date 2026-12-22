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
  fs.writeFileSync(join(rootDir, 'second.json'), '{"color": true}')
  const server = await startTestSshServer({ port: 0, rootDir })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId && !window.store.initLoadingData)
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      store._config.copyWhenSelect = true
      // Restore the personal build's layout on the first launch after upgrading.
      window.localStorage.setItem('sftp.splitLayout', JSON.stringify({ terminalPosition: 'bottom', terminalSize: 47 }))
      store.addItem({
        id: 'split-ssh', color: '#00bb99', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false
      }, 'bookmarks')
      store.onSelectBookmark('split-ssh')
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })

    const remote = page.locator('.session-current .sftp-remote-section')
    const terminal = page.locator('.session-current .term-wrap').first()
    const layout = async label => {
      await page.locator('.session-current .split-layout').click()
      await page.getByRole('menuitem', { name: label }).click()
    }
    await expect(remote.locator('[title="sample.txt"].sftp-item')).toBeVisible()
    const toolbar = page.locator('.session-current .session-toolbar')
    const actions = toolbar.locator('.keepalive-icon, .broadcast-icon, .ssh-tunnel-trigger, .session-more-toggle, .fullscreen-control-icon, .anticon-search')
    await expect(actions).toHaveCount(6)
    const sizes = await actions.evaluateAll(nodes => nodes.map(node => {
      const button = node.getBoundingClientRect()
      const icon = node.querySelector('svg').getBoundingClientRect()
      return [button.width, button.height, icon.width, icon.height, icon.y + icon.height / 2]
    }))
    expect(new Set(sizes.map(size => size.join(','))).size).toBe(1)
    expect(sizes[0][0]).toBeGreaterThanOrEqual(28)
    const connection = () => page.evaluate(() => window.store.transferSessions[window.store.activeTabId])
    await page.evaluate(() => window.refsStatic.get('terminal-suggestions').openPasswordSuggestions({ left: 120, top: 150, cellHeight: 18 }))
    const picker = page.locator('.password-picker')
    await expect(picker.locator('.password-current')).toBeVisible()
    await expect(picker.locator('.password-option').first().locator('.tab-title-tag > span')).toHaveCSS('color', 'rgb(0, 187, 153)')
    await expect(picker).not.toContainText(TEST_PASSWORD)
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
    const initial = await connection()
    expect(initial).toBeTruthy()
    // Switch axes without resizing the window or reconnecting.
    await expect(page.locator('.session-current .split-view-toggle svg')).toHaveAttribute('data-position', 'bottom')
    await expect(page.locator('.session-current .session-divider')).toHaveAttribute('aria-valuenow', '53')
    await layout('Terminal above')
    const splitter = page.locator('.session-current .session-split-view')
    for (const [side, axis, sign] of [['left', 'x', -1], ['below', 'y', 1], ['right', 'x', 1], ['above', 'y', -1]]) {
      await layout('Terminal ' + side)
      await expect.poll(async () => {
        const term = await terminal.boundingBox()
        const files = await remote.boundingBox()
        return Math.sign(term[axis] - files[axis])
      }).toBe(sign)
      await expect.poll(() => splitter.evaluate((el, axis) => {
        const dim = axis === 'x' ? 'width' : 'height'
        const panels = el.querySelectorAll(':scope > .session-panel')
        const total = Array.from(panels).reduce((sum, panel) => sum + panel.getBoundingClientRect()[dim], 0)
        return Math.abs(total - el.getBoundingClientRect()[dim])
      }, axis)).toBeLessThan(1)
      await expect.poll(() => remote.evaluate(el => {
        const wrap = el.closest('.sftp-wrap').getBoundingClientRect()
        return Math.abs(wrap.right - el.getBoundingClientRect().right)
      })).toBeLessThan(1)
      if (axis === 'x') {
        const handle = splitter.locator(':scope > .session-divider')
        const rect = await handle.boundingBox()
        const x = rect.x + rect.width / 2
        const y = rect.y + rect.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + 36, y, { steps: 6 })
        await page.mouse.up()
        await expect.poll(async () => (await handle.boundingBox()).x).toBeCloseTo(rect.x + 36, 0)
      }
    }
    await layout('Hide local pane')
    await expect(page.locator('.session-current .sftp-local-section')).toHaveCount(0)
    for (const [label, position] of [['Terminal right', 'right'], ['Terminal below', 'bottom'], ['Terminal left', 'left'], ['Terminal above', 'top']]) {
      await layout(label)
      await expect(page.locator('.session-current .split-view-toggle svg')).toHaveAttribute('data-position', position)
      await expect(page.locator('.session-current .sftp-local-section')).toHaveCount(0)
      await expect.poll(() => remote.evaluate(el => el.offsetWidth - el.parentElement.offsetWidth)).toBe(0)
    }
    await layout('Show local pane')
    await expect(page.locator('.session-current .sftp-local-section')).toBeVisible()
    expect(await connection()).toBe(initial)
    await remote.locator('[title="sample.txt"].sftp-item').dblclick()
    const editor = page.locator('.remote-editor .cm-content:visible')
    await expect(editor).toHaveText('original')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('edited')
    const dialog = page.getByRole('dialog', { name: 'Remote file editor' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Minimize editor' }).click()
    await expect(dialog).toBeHidden()
    await expect(remote).toBeVisible()
    await page.getByRole('button', { name: 'Restore editor' }).click()
    await expect(editor).toHaveText('edited')
    await remote.locator('[title="second.json"].sftp-item').dblclick()
    await expect(editor).toHaveText('{"color": true}')
    await expect(dialog.locator('.code-status:visible b')).toHaveText('JSON')
    await expect(editor.locator('.cm-line span').first()).toBeVisible()
    const tabs = dialog.locator('.remote-editor .ant-tabs-tab')
    await expect(tabs).toHaveCount(2)
    await dialog.getByRole('button', { name: 'Minimize editor' }).click()
    await remote.locator('[title="sample.txt"].sftp-item').dblclick()
    await expect(editor).toHaveText('edited')
    await expect(tabs).toHaveCount(2)
    const move = async (selector, dx, dy) => {
      const grip = await dialog.locator(selector).boundingBox()
      await page.mouse.move(grip.x + 6, grip.y + 6)
      await page.mouse.down()
      await page.mouse.move(grip.x + 6 + dx, grip.y + 6 + dy, { steps: 4 })
      await page.mouse.up()
    }
    const box = await dialog.boundingBox()
    await move('.remote-editor-title', 0, 24)
    await expect.poll(async () => (await dialog.boundingBox()).y).toBeCloseTo(box.y + 24, 0)
    await move('.remote-editor-resize', -32, -32)
    await expect.poll(async () => (await dialog.boundingBox()).width).toBeCloseTo(box.width - 32, 0)
    const resized = await dialog.boundingBox()
    expect(resized.height).toBeCloseTo(box.height - 32, 0)
    await page.locator('.remote-editor .ant-tabs-tab-remove').last().click()
    await expect(editor).toHaveText('edited')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(editor).toHaveText('original')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(editor).toHaveText('edited')
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeInViewport()
    // Simulate a denied open without ever running sudo on the test host.
    await page.evaluate(() => {
      const client = window.refs.get('sftp-' + window.store.activeTabId).sftp
      const upload = client.upload
      client.upload = options => {
        client.upload = upload
        options.onPermissionDenied(() => options.onError(new Error('denied')))
        return { destroy () {} }
      }
    })
    await save.click()
    const sudo = page.locator('.sudo-upload')
    await expect(sudo).toContainText('sample.txt')
    await sudo.locator('.ant-select').click()
    const current = page.locator('.sudo-options .password-current')
    await expect(current).toBeVisible()
    await expect(page.locator('.sudo-options')).not.toContainText(TEST_PASSWORD)
    await current.click()
    await expect(sudo.locator('.ant-select-prefix .tab-title-tag > span')).toHaveCSS('color', 'rgb(0, 187, 153)')
    await expect(sudo.locator('input[type=password]')).toHaveValue(TEST_PASSWORD)
    await sudo.locator('input[type=password]').fill('manual')
    await expect(sudo.locator('input[type=checkbox]')).toBeEnabled()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(editor).toHaveText('edited')
    expect(fs.readFileSync(file, 'utf8')).toBe('original')
    await save.click()
    await expect.poll(() => fs.readFileSync(file, 'utf8')).toBe('edited')
    await expect(editor).toBeVisible()
    await page.locator('.remote-editor .ant-tabs-tab-remove').first().click()
    await expect(editor).toBeHidden()
    await remote.locator('[title="second.json"].sftp-item').dblclick()
    await expect(editor).toHaveText('{"color": true}')
    const reopened = await dialog.boundingBox()
    expect(reopened.width).toBeCloseTo(resized.width, 0)
    expect(reopened.height).toBeCloseTo(resized.height, 0)
    await dialog.locator('.remote-editor-title button').last().click()
    await expect(dialog).toBeHidden()

    // Select the SSH fixture's greeting without overwriting the system clipboard.
    const copied = await page.evaluate(() => {
      const pane = window.refs.get('term-' + window.store.activeTabId)
      let text = ''
      pane.copyToClipboard = value => { text = value }
      pane.term.select(0, 0, 'Welcome'.length)
      return text
    })
    expect(copied).toBe('Welcome')

    // A new connection inherits the terminal's share, even on the right.
    await layout('Terminal right')
    const icon = page.locator('.session-current .split-view-toggle svg')
    await expect(icon).toHaveAttribute('data-position', 'right')
    const divider = await splitter.locator(':scope > .session-divider').boundingBox()
    const share = () => splitter.evaluate(el => el.firstElementChild.getBoundingClientRect().width / el.getBoundingClientRect().width)
    const startShare = await share()
    const width = (await splitter.boundingBox()).width
    const center = divider.x + divider.width / 2
    await page.mouse.move(center, divider.y + 80)
    await page.mouse.down()
    await page.mouse.move(center - 70, divider.y + 80, { steps: 8 })
    await page.mouse.up()
    await expect.poll(share).toBeCloseTo(startShare + 70 / width, 3)
    const saved = await share()
    const newTab = await page.evaluate(() => window.store.onSelectBookmark('split-ssh'))
    await page.waitForFunction(id => window.store.activeTabId === id, newTab)
    await expect(remote.locator('[title="sample.txt"].sftp-item')).toBeVisible()
    await expect(icon).toHaveAttribute('data-position', 'right')
    await expect.poll(share).toBeCloseTo(saved, 3)
    await layout('Automatic')
    await page.setViewportSize({ width: 1080, height: 900 })
    await expect(icon).toHaveAttribute('data-position', 'top')
    await page.setViewportSize({ width: 1690, height: 900 })
    await expect(icon).toHaveAttribute('data-position', 'left')
    await layout('Terminal above')
    await expect(icon).toHaveAttribute('data-position', 'top')
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

it('confirms protected reads and switches from editing to preview to download', async () => {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'preview-'))
  fs.mkdirSync(join(rootDir, 'private-dir'))
  const protectedText = 'restricted fixture'
  fs.writeFileSync(join(rootDir, 'protected.txt'), protectedText)
  fs.writeFileSync(join(rootDir, 'large.log'), 'preview\n'.repeat(400000))
  fs.writeFileSync(join(rootDir, 'huge.log'), '')
  fs.truncateSync(join(rootDir, 'huge.log'), 16 * 1024 * 1024 + 1)
  let requests = 0
  let listings = 0
  const server = await startTestSshServer({
    port: 0,
    rootDir,
    denyRead: path => path.endsWith('protected.txt') || path.endsWith('/private-dir'),
    // Simulate a sudo challenge over a real SSH channel. Never invoke sudo.
    handleExec (channel, command) {
      if (!command.startsWith('sudo ')) return false
      requests++
      const token = command.split(' ')[3]
      channel.once('data', chunk => {
        const valid = chunk.toString() === TEST_PASSWORD + '\n' && !command.includes(TEST_PASSWORD)
        if (valid && command.includes('private-dir')) {
          const name = ++listings === 1 ? 'inside.txt' : 'refreshed.txt'
          channel.write(name + '\0f644 19 1 1 0 0\0')
        } else if (valid) channel.write(protectedText)
        channel.exit(valid ? 0 : 1)
        channel.end()
      })
      channel.stderr.write(token)
      return true
    }
  })
  let app
  try {
    const { port } = server.address()
    ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.setViewportSize({ width: 1520, height: 920 })
    await page.evaluate(({ port, username, password }) => {
      const { store } = window
      store._config.sshSftpSplitView = true
      for (let i = 0; i < 14; i++) {
        store.addItem({ id: 'other' + i, title: 'Other ' + i, type: 'ssh', host: 'other.invalid', username, password }, 'bookmarks')
      }
      store.addItem({ id: 'preview', title: 'Preview host', type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false }, 'bookmarks')
      // History entries may have no source bookmark id.
      store.onSelectHistory({ type: 'ssh', host: '127.0.0.1', port, username, password, useSshAgent: false })
    }, { port, username: TEST_USERNAME, password: TEST_PASSWORD })
    const open = name => page.locator('.session-current .file-list.remote .sftp-item[title="' + name + '"]').dblclick()
    const dialog = page.locator('.remote-editor-pane:visible')
    const close = () => dialog.locator('.remote-editor-title button').last().click()
    const prompt = page.locator('.sudo-dialog:visible')
    await expect(page.locator('.session-current .split-view-toggle svg')).toHaveAttribute('data-position', 'top')
    await open('protected.txt')
    await expect(prompt).toContainText('Open with sudo')
    await prompt.locator('.ant-btn-default').click()
    await expect(dialog).toBeHidden()
    expect(requests).toBe(0)
    await open('protected.txt')
    await prompt.locator('.ant-select').click()
    const first = page.locator('.sudo-options .ant-select-item-option').first()
    await expect(first).toContainText('Current')
    await expect(first).toContainText('Preview host')
    await expect(page.locator('.sudo-options:visible .password-current')).toHaveCount(1)
    const list = page.locator('.sudo-options:visible [class$="-holder"]').first()
    await list.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect.poll(async () => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    const checkTop = async () => {
      await expect(first.locator('.password-current')).toBeInViewport()
      await expect.poll(async () => Math.abs((await first.boundingBox()).y - (await list.boundingBox()).y)).toBeLessThan(2)
    }
    await checkTop()
    await page.locator('.sudo-options:visible .ant-select-item-option').last().click()
    await prompt.locator('.ant-select').click()
    await checkTop()
    await first.click()
    await prompt.locator('.ant-btn-primary').click()
    await expect(dialog.locator('.cm-content')).toHaveText(protectedText)
    expect(requests).toBe(1)
    await close()
    await open('protected.txt')
    await expect(dialog.locator('.cm-content')).toHaveText(protectedText)
    await expect(prompt).toBeHidden()
    await close()
    await open('large.log')
    await expect(dialog.locator('.code-status')).toContainText('Read-only preview')
    await expect(dialog.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
    await expect(dialog.locator('.code-save')).toHaveCount(0)
    await close()
    await page.evaluate(() => {
      const client = window.refs.get('sftp-' + window.store.activeTabId).sftp
      client.download = options => {
        window.testDownload = options.remotePath
        return { destroy () {} }
      }
    })
    await open('huge.log')
    await expect.poll(() => page.evaluate(() => window.testDownload)).toMatch(/huge\.log$/)
    await expect(dialog).toBeHidden()
    await page.evaluate(() => window.refsStatic.get('terminal-suggestions').openPasswordSuggestions({ left: 120, top: 740, cellHeight: 18 }))
    const picker = page.locator('.password-picker')
    await expect(picker.locator('.suggestion-item').first()).toContainText('Current')
    await expect(picker.locator('.suggestion-item').first()).toContainText('Preview host')
    await expect(picker.locator('.password-current')).toHaveCount(1)
    await picker.locator('.terminal-suggestions-list').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(picker.locator('.password-current')).toBeInViewport()
    await page.keyboard.press('Escape')
    await open('private-dir')
    await expect(prompt).toContainText('View folder with sudo')
    await prompt.locator('.ant-btn-default').click()
    await expect(prompt).toBeHidden()
    expect(requests).toBe(2)
    await open('private-dir')
    await prompt.locator('input[aria-label="sudo password"]').fill(TEST_PASSWORD)
    await prompt.locator('.ant-btn-primary').click()
    await expect(page.locator('.session-current .file-list.remote .sftp-item[title="inside.txt"]')).toBeVisible()
    expect(requests).toBe(3)
    await page.locator('.session-current .file-list.remote .sftp-item[title="inside.txt"]').click({ button: 'right' })
    const more = page.locator('[data-menu-id$="more-submenu"]:visible')
    const refresh = page.locator('.ant-dropdown-menu-item[data-menu-id$="refresh"]:visible')
    await expect(more.or(refresh).first()).toBeVisible()
    if (await more.isVisible()) await more.hover()
    await refresh.click()
    await expect(page.locator('.session-current .file-list.remote .sftp-item[title="refreshed.txt"]')).toBeVisible()
    await expect(prompt).toBeHidden()
    expect(requests).toBe(4)

    // Simulate denied mutations in the pane. Cancel every prompt and ensure
    // none of the queued operations are sent over the SSH channel.
    const actions = [
      ['touch', 'Create file'], ['mkdir', 'Create folder'], ['rename', 'Rename', '/other'],
      ['mv', 'Move', '/dest/name'], ['chmod', 'Change permissions', '640'],
      ['rm', 'Delete file'], ['rmdir', 'Delete folder']
    ]
    await page.evaluate(actions => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      window.mutations = Promise.all(actions.map(async ([func, label, value]) => {
        panel.sftp[func] = async () => { throw Object.assign(new Error('Denied'), { allowSudo: true }) }
        return panel.runRemote(func, '/private-dir/name', value).catch(error => error.sudoCancelled)
      }))
    }, actions)
    for (const [func, label, value] of actions) {
      await expect(prompt).toContainText(label + ' with sudo')
      await expect(prompt.locator('.sudo-target')).toContainText('/private-dir/name')
      if (value) await expect(prompt.locator('.sudo-target')).toContainText(value)
      if (func.startsWith('rm')) await expect(prompt).toContainText('cannot be undone')
      await prompt.locator('.ant-btn-default').click()
    }
    expect(await page.evaluate(() => window.mutations)).toEqual(actions.map(() => true))
    expect(requests).toBe(4)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})

async function withSplitSession (run) {
  const rootDir = fs.mkdtempSync(join(appOptions.env.TEMP, 'split-'))
  for (const name of ['remote.txt', 'remote1.txt', 'remote2.txt']) {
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
    await expect(remote.locator('.sftp-keyword-bar')).toHaveText('rem')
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
    await expect(remote.locator('.sftp-keyword-bar')).toHaveText('r')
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
    await expect(remote.locator('.sftp-keyword-bar')).toHaveText('r')
    await expect(rows.nth(1)).toBeInViewport({ ratio: 0.95 })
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
