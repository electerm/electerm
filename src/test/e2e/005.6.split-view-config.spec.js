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
    await expect(page.locator('.session-current .split-view-toggle svg')).toHaveAttribute('data-position', 'top')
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
    const center = divider.x + divider.width / 2
    await page.mouse.move(center, divider.y + 80)
    await page.mouse.down()
    await page.mouse.move(center - 70, divider.y + 80, { steps: 8 })
    await page.mouse.up()
    const share = () => splitter.evaluate(el => el.firstElementChild.getBoundingClientRect().width / el.getBoundingClientRect().width)
    await expect.poll(share).toBeGreaterThan(0.52)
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
        if (valid) channel.write(command.includes('private-dir') ? 'inside.txt\0f644 19 1 1 0 0\0' : protectedText)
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
    expect(requests).toBe(1)
    await open('private-dir')
    await prompt.locator('input[aria-label="sudo password"]').fill(TEST_PASSWORD)
    await prompt.locator('.ant-btn-primary').click()
    await expect(page.locator('.session-current .file-list.remote .sftp-item[title="inside.txt"]')).toBeVisible()
    expect(requests).toBe(2)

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
    expect(requests).toBe(2)
  } finally {
    await app?.close()
    await stopTestSshServer(server)
  }
})
