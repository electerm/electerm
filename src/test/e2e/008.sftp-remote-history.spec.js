const { test, expect, _electron: electron } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const { once } = require('node:events')
const { existsSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const net = require('node:net')
const { startProxy, connected } = require('../common/connect-proxy')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const {
  attachSftp, startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')

test('a cut survives a global proxy change between two SFTP connections to the same address', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sftp-paste-'))
  const options = isolatedAppOptions(root)
  const direct = join(root, 'direct')
  const proxied = join(root, 'proxied')
  mkdirSync(direct)
  mkdirSync(join(proxied, 'inbox'), { recursive: true })
  writeFileSync(join(direct, 'app.conf'), 'source')
  writeFileSync(join(proxied, 'app.conf'), 'other')
  const source = await startTestSshServer({ port: 0, rootDir: direct })
  const target = await startTestSshServer({ port: 0, rootDir: proxied })
  let app, closeProxy
  try {
    const port = source.address().port
    ensureKnownHostsEntry(port, undefined, options.env.HOME)
    const proxy = await startProxy({ after: fn => { closeProxy = fn } }, (req, socket) => {
      if (req.url !== '127.0.0.1:' + port) return socket.destroy()
      const peer = net.connect(target.address().port, '127.0.0.1', () => {
        socket.write(connected)
        socket.pipe(peer).pipe(socket)
      })
      socket.on('close', () => peer.destroy())
      peer.on('error', () => socket.destroy())
    })
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => {
      let clipboard = ''
      window.pre.writeClipboard = text => { clipboard = text }
      window.pre.readClipboard = () => clipboard
    })
    const open = startDirectory => page.evaluate(tab => window.store.addTab(tab), {
      type: 'ssh',
      host: '127.0.0.1',
      port,
      username: TEST_USERNAME,
      password: TEST_PASSWORD,
      enableSftp: true,
      enableSsh: false,
      startDirectory,
      startDirectoryLocal: options.env.HOME
    })
    const item = (side, name) => page.locator('.session-current .sftp-' + side + '-section .real-file-item[title="' + name + '"]')
    const first = await open('/')
    await item('remote', 'app.conf').click()
    await page.keyboard.press('ControlOrMeta+x')
    expect(await page.evaluate(() => window.pre.readClipboard())).toBe('remote:/app.conf')
    await page.evaluate(proxy => window.store.setConfig({ enableGlobalProxy: true, proxy }), proxy)
    const second = await open('/inbox')
    const blank = side => page.locator('.session-current .sftp-' + side + '-section .virtual-file-unit')
    const pasteSide = () => page.evaluate(id => window.refs.get('sftp-' + id).getShortcutTarget(), second)
    await expect(page.locator('.session-current .sftp-remote-section .sftp-title input')).toHaveValue('/inbox')
    await item('local', 'Documents').click()
    // No entry to select in the empty destination. A blank click must
    // switch the shortcut target even after the other side had focus.
    await blank('remote').click()
    await expect.poll(pasteSide).toBe('remote')
    await page.keyboard.press('ControlOrMeta+v')
    await expect(item('remote', 'app.conf')).toBeVisible({ timeout: 15000 })
    expect(readFileSync(join(proxied, 'inbox', 'app.conf'), 'utf8')).toBe('source')
    expect(readFileSync(join(proxied, 'app.conf'), 'utf8')).toBe('other')
    expect(readFileSync(join(direct, 'app.conf'), 'utf8')).toBe('source')
    await item('remote', 'app.conf').click()
    await blank('local').click()
    await expect.poll(pasteSide).toBe('local')
    await page.keyboard.press('ControlOrMeta+v')
    await expect(item('local', 'app.conf')).toBeVisible({ timeout: 15000 })
    expect(readFileSync(join(options.env.HOME, 'app.conf'), 'utf8')).toBe('source')
    await page.evaluate(id => window.store.delTab(id), first)
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.getByText('Cannot paste:', { exact: false })).toBeVisible()
  } finally {
    await app?.close()
    await closeProxy?.()
    await stopTestSshServer(source)
    await stopTestSshServer(target)
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('synchronized browsing opens matching folders together and preserves both panes on failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sftp-browsing-'))
  const options = isolatedAppOptions(root)
  const local = join(root, 'local')
  const remote = join(root, 'remote')
  for (const base of [local, remote]) mkdirSync(join(base, 'shared', 'nested'), { recursive: true })
  mkdirSync(join(local, 'local-only'))
  mkdirSync(join(remote, 'remote-only'))
  mkdirSync(join(local, 'collision'))
  writeFileSync(join(remote, 'collision'), '')
  for (const base of [local, remote]) mkdirSync(join(base, 'paged'))
  for (let i = 0; i < 170; i++) writeFileSync(join(remote, 'paged', String(i)), '')
  const server = await startTestSshServer({ port: 0, rootDir: remote })
  let app
  try {
    const port = server.address().port
    ensureKnownHostsEntry(port, undefined, options.env.HOME)
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(tab => window.store.addTab(tab), {
      type: 'ssh',
      host: '127.0.0.1',
      port,
      username: TEST_USERNAME,
      password: TEST_PASSWORD,
      enableSftp: true,
      enableSsh: false,
      startDirectory: '/',
      startDirectoryLocal: local
    })
    const left = page.locator('.session-current .sftp-local-section')
    const right = page.locator('.session-current .sftp-remote-section')
    const toggle = left.getByRole('button', { name: 'Synchronized browsing' })
    const open = (pane, name) => pane.locator('.real-file-item[title="' + name + '"]').dblclick()
    const paths = async (l, r) => {
      await expect(left.locator('.sftp-title input')).toHaveValue(l)
      await expect(right.locator('.sftp-title input')).toHaveValue(r)
    }
    // A fallback LIST can succeed for a file, even when a previously
    // visited parent has since been replaced with one.
    const expectFileCollision = async name => {
      await page.evaluate(async name => {
        const panel = window.refs.get('sftp-' + window.store.activeTabId)
        const { canPage, sftp } = panel
        const { list, stat } = sftp
        panel.canPage = false
        sftp.list = async () => [{ name: 'collision', type: '-' }]
        if (!name) sftp.stat = () => stat('/collision')
        try {
          await panel.browseDirectory('local', name)
        } finally {
          Object.assign(sftp, { list, stat })
          panel.canPage = canPage
        }
      }, name)
      const warning = page.locator('.notification.warning').filter({ hasText: 'Not a directory' })
      await expect(warning).toBeVisible()
      await warning.locator('.notification-close').click()
    }
    await paths(local, '/')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(toggle.locator('.anticon-disconnect')).toBeVisible()
    const [button, localBar, remoteBar] = await Promise.all([
      toggle.boundingBox(), left.locator('.sftp-title').boundingBox(), right.locator('.sftp-title').boundingBox()
    ])
    const divider = (localBar.x + localBar.width + remoteBar.x) / 2
    expect(Math.abs(button.x + button.width / 2 - divider)).toBeLessThan(1)
    for (const bar of [localBar, remoteBar]) {
      expect(button.y + button.height / 2).toBeLessThan(bar.y)
      expect(button.y + button.height).toBeGreaterThan(bar.y)
    }
    await expect(toggle).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    // Keyboard activation must not filter the folder or open the selected row.
    await left.locator('.real-file-item[title="shared"]').click()
    await toggle.press('Space')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(left.locator('.sftp-keyword-bar')).toHaveCount(0)
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await paths(local, '/')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(toggle.locator('.anticon-link')).toBeVisible()
    await expect(toggle).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await open(left, 'shared')
    await paths(join(local, 'shared'), '/shared')
    await open(right, 'nested')
    await paths(join(local, 'shared', 'nested'), '/shared/nested')
    await right.locator('.virtual-file-unit').dblclick()
    await expect(page.locator('.notification.warning')).toHaveCount(0)
    await expectFileCollision()
    await paths(join(local, 'shared', 'nested'), '/shared/nested')
    await left.locator('.parent-file-item').dblclick()
    await paths(join(local, 'shared'), '/shared')
    await right.locator('.anticon-arrow-up').click()
    await paths(local, '/')
    for (const [pane, name] of [[left, 'local-only'], [right, 'remote-only']]) {
      await open(pane, name)
      const warning = page.locator('.notification.warning').filter({ hasText: 'Synchronized browsing' })
      await expect(warning).toBeVisible()
      await warning.locator('.notification-close').click()
      await paths(local, '/')
    }
    expect(existsSync(join(remote, 'local-only'))).toBe(false)
    expect(existsSync(join(local, 'remote-only'))).toBe(false)

    await expectFileCollision('collision')
    await paths(local, '/')

    // A local refresh can supersede a remote page without another remote read.
    const discarded = await page.evaluate(async () => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      const { sftp } = panel
      const { listPage, discardDirectory } = sftp
      let result
      sftp.listPage = async (...args) => {
        sftp.listPage = listPage
        const page = await listPage(...args)
        await panel.localList()
        // A delayed removal in the canceled destination must not revive it.
        await panel.refreshAfterRemoval([{ path: '/paged', name: 'old' }])
        return page
      }
      sftp.discardDirectory = cursor => {
        result = discardDirectory(cursor)
        return result
      }
      try {
        await panel.browseDirectory('remote', 'paged')
        return result
      } finally {
        Object.assign(sftp, { listPage, discardDirectory })
      }
    })
    expect(discarded).toBe(true)
    await paths(local, '/')

    // A removal in the visible folder still needs its deferred refresh.
    await rm(join(remote, 'collision'))
    await page.evaluate(async () => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      const { sftp } = panel
      const { listPage } = sftp
      sftp.listPage = async (...args) => {
        sftp.listPage = listPage
        const page = await listPage(...args)
        panel.refreshAfterRemoval([{ path: '/', name: 'collision' }])
        await panel.localList()
        return page
      }
      await panel.browseDirectory('remote', 'shared')
    })
    await expect(right.locator('.real-file-item[title="collision"]')).toHaveCount(0)
    await paths(local, '/')

    // A newer, independent navigation must supersede both staged listings.
    await page.evaluate(async () => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      const read = panel.getLocalList
      let release
      panel.getLocalList = () => new Promise(resolve => { release = () => resolve([]) })
      const pending = panel.browseDirectory('remote', 'shared')
      panel.getLocalList = read
      await panel.navigate('remote', '/shared')
      release()
      await pending
    })
    await paths(local, '/shared')
    await toggle.click()
    await expect(toggle.locator('.anticon-disconnect')).toBeVisible()
    await open(right, 'nested')
    await paths(local, '/shared/nested')
  } finally {
    await app?.close()
    await stopTestSshServer(server)
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('SSH opens SFTP on first visible file pane or explicit file request', async () => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'sftp-visibility-'))
  const remote = join(root, 'remote')
  mkdirSync(remote)
  writeFileSync(join(remote, 'sentinel'), '')
  mkdirSync(join(remote, 'current'))
  writeFileSync(join(remote, 'current', 'followed'), '')
  let channels = 0
  let releaseAuth
  const shells = []
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    client.on('error', () => {})
    client.on('authentication', auth => {
      if (auth.username === 'file-only') releaseAuth = () => auth.accept()
      else auth.accept()
    })
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept?.())
      session.on('shell', accept => {
        accept()
        shells.push(client)
      })
      session.on('sftp', accept => {
        channels++
        attachSftp(accept(), remote)
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.store.activeTabId)
    const open = (overrides = {}) => page.evaluate(([port, overrides]) => {
      window.store.setConfig({ autoReconnectTerminal: false })
      window.store.addTab({
        type: 'ssh',
        host: '127.0.0.1',
        port,
        username: 'tester',
        password: 'test',
        enableSftp: true,
        startDirectory: '/',
        sshSftpSplitView: false,
        ...overrides
      })
      return window.store.activeTabId
    }, [server.address().port, overrides])
    const ready = id => page.waitForFunction(id => !!window.refs.get('sftp-' + id)?.sessionEndpoint, id)
    const hasClient = id => page.evaluate(id => {
      const panel = window.refs.get('sftp-' + id)
      return !!(panel.connection || panel.sftp)
    }, id)
    const select = id => page.evaluate(id => window.store.clickTab(id, window.store.tabs.find(t => t.id === id).batch), id)
    const edit = (id, change) => page.evaluate(([id, change]) => {
      window.refs.get('sftp-' + id).props.editTab(id, change)
    }, [id, change])
    const file = page.locator('.session-current .sftp-remote-section .real-file-item[title="sentinel"]')
    const followed = page.locator('.session-current .sftp-remote-section .real-file-item[title="followed"]')
    const changeDirectory = async id => {
      await page.evaluate(id => window.refs.get('term-' + id).setCwd('/current'), id)
      await page.waitForFunction(id => window.refs.get('sftp-' + id).props.cwd === '/current', id)
    }
    const first = await open()
    await page.getByRole('button', { name: 'Trust and Save' }).click()
    await ready(first)
    expect(await hasClient(first)).toBe(false)
    const second = await open()
    await ready(second)
    await edit(first, { sshSftpSplitView: true })
    await page.waitForFunction(id => window.refs.get('sftp-' + id).props.sshSftpSplitView, first)
    expect(await hasClient(first)).toBe(false)
    expect(channels).toBe(0)
    await select(first)
    await expect(file).toBeVisible()
    expect(channels).toBe(1)
    await edit(first, { sshSftpSplitView: false, pane: 'terminal' })
    await expect(file).toBeHidden()
    await edit(first, { pane: 'fileManager' })
    await expect(file).toBeVisible()
    expect(channels).toBe(1)
    await select(second)
    await page.evaluate(tabId => window.store.mcpSftpList({ tabId, remotePath: '/' }), second)
    await edit(second, { pane: 'fileManager' })
    await expect(file).toBeVisible()
    expect(channels).toBe(2)

    await edit(second, { pane: 'terminal' })
    await expect(file).toBeHidden()
    shells[1].end()
    await expect(page.locator('.session-current .terminal-session-stopped')).toBeVisible({ timeout: 15000 })
    await page.keyboard.press('Enter')
    await expect.poll(() => shells.length).toBe(3)
    const reconnected = await page.evaluate(() => window.store.activeTabId)
    await ready(reconnected)
    expect(await hasClient(reconnected)).toBe(false)
    expect(channels).toBe(2)
    await edit(reconnected, { sshSftpSplitView: true })
    await expect(file).toBeVisible()
    expect(channels).toBe(3)

    const split = await open({ sshSftpSplitView: true })
    await ready(split)
    await expect(file).toBeVisible()
    expect(channels).toBe(4)

    // Older bookmarks infer SSH from the host.
    await page.evaluate(() => window.store.setConfig({ sftpPathFollowSsh: true }))
    const legacy = await open({ type: undefined })
    await ready(legacy)
    await changeDirectory(legacy)
    expect(await hasClient(legacy)).toBe(false)
    await edit(legacy, { pane: 'fileManager' })
    await expect(followed).toBeVisible()
    expect(channels).toBe(5)

    // A file-only session needs its file channel even if authentication
    // finishes in the background. There is no shell to keep it attached.
    const files = await open({ username: 'file-only', enableSsh: false })
    await expect.poll(() => !!releaseAuth).toBe(true)
    await select(legacy)
    await page.waitForFunction(id => !window.refs.get('sftp-' + id).isActive(), files)
    releaseAuth()
    await ready(files)
    await expect.poll(() => channels).toBe(6)
    await select(files)
    await expect(file).toBeVisible()

    // Hold both listings so neither can finish before the shell changes cwd.
    const slow = await open()
    await ready(slow)
    await page.evaluate(id => {
      const panel = window.refs.get('sftp-' + id)
      const gate = new Promise(resolve => { window.releaseListings = resolve })
      const { localList, connectRemote } = panel
      panel.localList = () => gate.then(localList)
      panel.connectRemote = () => gate.then(connectRemote)
    }, slow)
    await edit(slow, { sshSftpSplitView: true })
    await page.waitForFunction(id => !!window.refs.get('sftp-' + id).requests.remote, slow)
    await changeDirectory(slow)
    await page.evaluate(() => window.releaseListings())
    await expect(followed).toBeVisible()
    expect(channels).toBe(7)
  } finally {
    await app?.close()
    for (const client of shells) client.end()
    server.close()
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('remote history respects the authenticated user, pane selection and late link resolution', async () => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'sftp-accounts-'))
  const options = isolatedAppOptions(root)
  const remote = join(root, 'remote')
  mkdirSync(join(remote, 'many'), { recursive: true })
  symlinkSync(remote, join(remote, 'many', 'zz-link'), process.platform === 'win32' ? 'junction' : 'dir')
  for (let i = 0; i < 140; i++) writeFileSync(join(remote, 'many', String(i)), '')
  writeFileSync(join(options.env.HOME, 'local-file'), '')
  const shared = join(root, 'shared')
  mkdirSync(shared)
  let delayStat = false
  let release
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    client.on('error', () => {})
    client.on('authentication', auth => auth.accept())
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('sftp', accept => {
        const sftp = accept()
        attachSftp(sftp, remote)
        const [stat] = sftp.listeners('STAT')
        sftp.off('STAT', stat)
        sftp.on('STAT', (id, path) => {
          if (delayStat && path === '/many/zz-link') release = () => stat(id, path)
          else stat(id, path)
        })
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    const pane = side => page.locator('.session-current .sftp-' + side + '-section')
    const remotePane = pane('remote')
    const localPane = pane('local')
    const address = remotePane.locator('.sftp-title input')
    const history = side => pane(side).getByRole('button', { name: 'History', exact: true })
    const open = async (username, trust = false) => {
      const id = await page.evaluate(port => {
        window.store.addTab({
          type: 'ssh',
          srcId: 'same-bookmark',
          host: '127.0.0.1',
          username: '',
          password: 'test',
          port,
          enableSftp: true,
          enableSsh: false,
          startDirectory: '/'
        })
        return window.store.activeTabId
      }, server.address().port)
      const prompt = page.locator('.custom-modal-wrap input').first()
      await prompt.fill(username)
      await prompt.press('Enter')
      if (trust) await page.getByRole('button', { name: 'Trust and Save' }).click()
      await expect(address).toHaveValue('/')
      return id
    }
    const alice = await open('alice', true)
    await remotePane.locator('.real-file-item[title="many"]').dblclick()
    const link = remotePane.locator('.real-file-item[title="zz-link"]')
    await expect(link).toHaveClass(/directory/)
    await link.click()
    await remotePane.locator('.anticon-arrow-up').click()
    await expect(address).toHaveValue('/')
    // Sort by name ascending so the unresolved link is the last file.
    await remotePane.locator('.shi-name.sftp-header-box').click()
    await remotePane.locator('.shi-name.sftp-header-box').click()
    delayStat = true
    await history('remote').click()
    await remotePane.getByRole('button', { name: '/many zz-link', exact: true }).click()
    await expect(link).toHaveClass(/selected/)
    await expect(link).toBeInViewport()
    await expect.poll(() => !!release).toBe(true)
    await address.fill('/missing')
    await address.press('Enter')
    await expect(address).toHaveValue('/many')
    delayStat = false
    release()
    await expect(link).toHaveClass(/directory/)
    await expect(link).toBeInViewport()
    await expect(link).toHaveClass(/selected/)

    await remotePane.locator('.anticon-arrow-up').click()
    await expect(address).toHaveValue('/')
    const local = localPane.locator('.real-file-item[title="local-file"]')
    await local.click()
    await page.evaluate(() => window.refs.get('sftp-' + window.store.activeTabId).updateCwd('/many'))
    await expect(address).toHaveValue('/many')
    await expect(local).toHaveClass(/selected/)
    await expect(remotePane.locator('.selected.real-file-item')).toHaveCount(0)
    await page.evaluate(() => { window.pre.writeClipboard = text => { window.copiedPath = text } })
    await page.keyboard.press('ControlOrMeta+c')
    await expect.poll(() => page.evaluate(() => window.copiedPath)).toBe(join(options.env.HOME, 'local-file'))

    await open('bob')
    await history('remote').click()
    await expect(remotePane.locator('.sftp-locations')).toBeVisible()
    await expect(remotePane.locator('.sftp-location')).toHaveCount(0)
    const localAddress = localPane.locator('.sftp-title input')
    await localAddress.fill(shared)
    await localAddress.press('Enter')
    await expect(localPane.locator('.real-file-item[title="local-file"]')).toHaveCount(0)
    await page.locator('.tabs .tab[data-id="' + alice + '"]').click()
    await history('local').click()
    await expect(localPane.getByRole('button', { name: shared, exact: true })).toBeVisible()
    await open('alice')
    await history('remote').click()
    await expect(remotePane.getByRole('button', { name: '/many zz-link', exact: true })).toBeVisible()
  } finally {
    await app?.close()
    server.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('SFTP reads only the visible prefix until scrolling or a whole-directory action', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sftp-paging-'))
  const listings = []
  let removed = false
  let alreadyGone = false
  let pauseHistory = false
  let missingMulti = false
  let missingFirst = false
  let brokenLinks = false
  const failedStats = []
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    client.on('error', () => {})
    client.on('authentication', auth => auth.accept())
    client.on('ready', () => client.on('session', accept => {
      accept().on('sftp', accept => {
        const sftp = accept()
        sftp.on('STAT', id => failedStats.push(() => sftp.status(id, utils.sftp.STATUS_CODE.NO_SUCH_FILE)))
        sftp.on('REMOVE', (id, path) => {
          if (path === '/already-gone/file-000001') {
            alreadyGone = true
            return sftp.status(id, utils.sftp.STATUS_CODE.NO_SUCH_FILE)
          }
          removed = path === '/removed/file-000001'
          sftp.status(id, utils.sftp.STATUS_CODE.OK)
        })
        sftp.on('OPENDIR', (id, path) => {
          let total = 720
          if (path === '/large' && !listings.length) total = 508030
          if (path === '/wrap-retry') total = 350
          if (['/cancel', '/cancel-select', '/scroll-refresh', '/dotfiles'].includes(path)) total = 6000
          const missing = (path === '/removed' && removed) || (path === '/already-gone' && alreadyGone) ||
            (path === '/multi' && missingFirst) ||
            (path === '/move-source' && listings.some(dir => dir.path === path))
          const skip = (path === '/pending-removal' && listings.filter(l => l.path === path).length >= 2) ||
            (path === '/multi' && missingMulti)
          const index = listings.push({ path, total, skip, sent: 0, offset: missing ? 1 : 0 }) - 1
          sftp.handle(id, Buffer.from(String(index)))
        })
        sftp.on('READDIR', (id, handle) => {
          const dir = listings[Number(handle)]
          if (pauseHistory && dir.sent === 200) dir.pause = true
          if (dir.fail) return sftp.status(id, utils.sftp.STATUS_CODE.FAILURE)
          if (dir.sent === dir.total) return sftp.status(id, utils.sftp.STATUS_CODE.EOF)
          const batch = Array.from({ length: Math.min(100, dir.total - dir.sent) }, () => {
            if (dir.skip && dir.sent === 200) dir.offset = 1
            const hidden = (dir.path === '/dotfiles' && dir.sent < 2900) ||
              (dir.path === '/keys' && dir.sent >= 201 && dir.sent < 500)
            const prefix = hidden ? '.file-' : 'file-'
            const filename = prefix + String(++dir.sent + dir.offset).padStart(6, '0')
            const dangling = (['/wrap-link', '/wrap-retry'].includes(dir.path) && dir.sent === dir.total) ||
              (dir.path === '/keys' && [201, 501].includes(dir.sent)) ||
              (dir.path === '/keys-regular' && [202, 204, 206].includes(dir.sent))
            const mode = dangling || (brokenLinks && dir.sent <= 50) ? 0o120777 : 0o100644
            return { filename, longname: filename, attrs: { mode } }
          })
          if (dir.pause) dir.release = () => dir.fail ? sftp.status(id, utils.sftp.STATUS_CODE.FAILURE) : sftp.name(id, batch)
          else sftp.name(id, batch)
        })
        sftp.on('CLOSE', (id, handle) => {
          listings[Number(handle)].closed = true
          sftp.status(id, utils.sftp.STATUS_CODE.OK)
        })
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(port => window.store.addTab({
      type: 'ssh',
      host: '127.0.0.1',
      username: 'test',
      password: 'test',
      port,
      enableSftp: true,
      enableSsh: false,
      startDirectory: '/large'
    }), server.address().port)
    await page.getByRole('button', { name: 'Trust and Save' }).click()
    const pane = page.locator('.session-current .sftp-remote-section')
    const address = pane.locator('.sftp-title input')
    const first = pane.locator('.real-file-item').first()
    const more = pane.locator('.sftp-expand-all')
    // Expected errors cover the bottom rows of the remote pane until dismissed.
    const dismissError = async message => {
      const notice = page.locator('.notification.error').filter({
        has: page.getByTitle(message, { exact: true })
      })
      await notice.locator('.notification-close').click()
      await expect(notice).toHaveCount(0)
    }
    const expectRetry = async (message = 'Failure') => {
      await expect(more).toContainText(/retry/i)
      await dismissError(message)
    }
    const scroll = () => pane.locator('.sftp-table-content').evaluate(el => { el.scrollTop = el.scrollHeight })
    const navigate = async path => {
      await address.fill(path)
      await address.press('Enter')
      await expect.poll(() => page.evaluate(() =>
        window.refs.get('sftp-' + window.store.activeTabId).state.remotePath
      )).toBe(path)
      await expect(more).toContainText('200+')
    }
    await expect(first).toHaveAttribute('title', 'file-000001')
    await expect(more).toContainText('200+')
    const [large] = listings
    expect(large.sent).toBe(200)
    await scroll()
    await expect(more).toContainText('500+')
    expect(large.sent).toBe(500)
    large.pause = true
    await scroll()
    await expect.poll(() => !!large.release).toBe(true)
    await navigate('/sort')
    await expect.poll(() => large.closed).toBe(true)
    large.release()
    const sorting = listings.at(-1)
    sorting.pause = true
    await pane.locator('.shi-name.sftp-header-box').click()
    await expect.poll(() => !!sorting.release).toBe(true)
    await first.click({ button: 'right' })
    const rename = page.locator('.ant-dropdown-menu-item[data-menu-id$="doRename"]:visible')
    await expect(rename).toHaveClass(/disabled/)
    await page.keyboard.press('Escape')
    sorting.pause = false
    sorting.release()
    await expect(more).toHaveCount(0)
    await expect(first).toHaveAttribute('title', 'file-000720')
    await expect.poll(() => sorting.closed).toBe(true)
    await first.click({ button: 'right' })
    await expect(rename).toBeEnabled()
    await page.keyboard.press('Escape')

    // A refresh of this same directory should preserve the requested sort.
    const beforeRefresh = listings.length
    await address.press('Enter')
    await expect.poll(() => listings.length).toBeGreaterThan(beforeRefresh)
    await expect.poll(() => listings.at(-1).sent).toBe(720)
    await expect(more).toHaveCount(0)
    await expect(first).toHaveAttribute('title', 'file-000720')
    await expect(pane.locator('.shi-name.sftp-header-box')).toHaveClass(/is-sorting/)

    // Do not rebuild the whole index for every page of hidden entries.
    await page.evaluate(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      panel.setState({ remoteShowHiddenFile: false })
      const build = panel.buildTree
      window.indexSizes = []
      panel.buildTree = (rows, type, path) => {
        if (type === 'remote' && path === '/dotfiles') window.indexSizes.push(rows.length)
        return build(rows, type, path)
      }
    })
    await address.fill('/dotfiles')
    await address.press('Enter')
    await expect(first).toHaveAttribute('title', 'file-002901')
    expect(await page.evaluate(() => window.indexSizes)).toEqual([200, 3200])
    expect(listings.at(-1).sent).toBe(3200)

    const selectionSize = () => page.evaluate(() =>
      window.refs.get('sftp-' + window.store.activeTabId).state.selectedFiles.size)
    for (const query of ['720', 'missing']) {
      await navigate('/filter-' + query)
      const filtering = listings.at(-1)
      filtering.pause = true
      await first.click()
      await page.keyboard.type(query)
      await expect.poll(() => !!filtering.release).toBe(true)
      await page.keyboard.press('ArrowDown')
      expect(await selectionSize()).toBe(0)
      filtering.pause = false
      filtering.release()
      await expect(more).toHaveCount(0)
      if (query === '720') {
        await expect(first).toHaveAttribute('title', 'file-000720')
        await expect(first).toHaveClass(/selected/)
        await expect(pane.locator('.real-file-item')).toHaveCount(1)
      } else {
        expect(await selectionSize()).toBe(0)
      }
    }

    // Clearing a filter stops a full scan after the in-flight batch.
    await navigate('/cancel')
    const cancelled = listings.at(-1)
    cancelled.pause = true
    await first.click()
    await page.keyboard.type('z')
    await expect.poll(() => !!cancelled.release).toBe(true)
    await page.keyboard.press('Escape')
    cancelled.pause = false
    cancelled.release()
    await expect(more).toContainText('4300+')
    expect(cancelled.sent).toBe(4300)
    await scroll()
    await expect(more).toContainText('4600+')

    await navigate('/cancel-select')
    const superseded = listings.at(-1)
    superseded.pause = true
    await first.click()
    await page.keyboard.press('ControlOrMeta+a')
    await expect.poll(() => !!superseded.release).toBe(true)
    const replacement = pane.locator('.real-file-item[title="file-000002"]')
    await replacement.click()
    superseded.pause = false
    superseded.release()
    await expect(more).not.toHaveClass(/ant-btn-loading/)
    await expect(replacement).toHaveClass(/selected/)
    expect(superseded.sent).toBeLessThan(superseded.total)

    await navigate('/select')
    await first.click()
    await page.keyboard.press('ControlOrMeta+a')
    await expect.poll(selectionSize).toBe(720)
    // The original file-000001 is now last in the sorted view. Shift-click
    // the second row to shrink the selection from the end of the list.
    await pane.locator('.real-file-item[title="file-000719"]').click({ modifiers: ['Shift'] })
    await expect.poll(selectionSize).toBe(2)

    // Home clears the filter even when the path stays the same. Never
    // apply an interrupted filtered Select all to the entire directory.
    await navigate('/large')
    const home = listings.at(-1)
    home.pause = true
    await first.click()
    await page.keyboard.type('001')
    await expect.poll(() => !!home.release).toBe(true)
    await page.keyboard.press('ControlOrMeta+a')
    await pane.locator('.sftp-title .anticon-home').click({ timeout: 5000 })
    await expect.poll(() => home.closed).toBe(true)
    home.release()
    await expect.poll(() => page.evaluate(() =>
      window.refs.get('sftp-' + window.store.activeTabId).state.remoteReading)).toBe(false)
    expect(await selectionSize()).toBe(0)
    await expect(more).toContainText('200+')

    // A background refresh (for example after a transfer) replaces the
    // cursor while a whole-directory action is waiting for another page.
    for (const action of ['select', 'expand']) {
      await navigate('/refresh-' + action)
      const interrupted = listings.at(-1)
      interrupted.pause = true
      if (action === 'select') {
        await first.click()
        await page.keyboard.press('ControlOrMeta+a')
      } else {
        await more.click()
      }
      await expect.poll(() => !!interrupted.release).toBe(true)
      await page.evaluate(() => window.refs.get('sftp-' + window.store.activeTabId).remoteList())
      await expect.poll(() => interrupted.closed).toBe(true)
      interrupted.release()
      await expect(more).toHaveCount(0)
      expect(listings.at(-1).sent).toBe(720)
      if (action === 'select') expect(await selectionSize()).toBe(720)
    }

    // A successful remote move removes the selected source. Its refresh
    // should not scan the entire directory looking for the old filename.
    await navigate('/move-source')
    await first.click()
    await page.evaluate(() => {
      const tabId = window.store.activeTabId
      const panel = window.refs.get('sftp-' + tabId)
      panel.sftp.mv = async (from, to) => { window.moved = [from, to] }
      panel.addTransferList([{
        id: 'paging-move',
        tabId,
        typeFrom: 'remote',
        typeTo: 'remote',
        fromFile: panel.getSelectedFiles()[0],
        fromPath: '/move-source/file-000001',
        toPath: '/move-source/sub/file-000001',
        operation: 'mv'
      }])
    })
    await expect.poll(() => failedStats.length).toBe(1)
    failedStats.pop()()
    await expect.poll(() => page.evaluate(() => window.moved))
      .toEqual(['/move-source/file-000001', '/move-source/sub/file-000001'])
    await expect(first).toHaveAttribute('title', 'file-000002')
    await expect(more).not.toHaveClass(/ant-btn-loading/)
    expect(listings.at(-1).sent).toBe(200)
    expect(await selectionSize()).toBe(0)

    // A removal finishing while Select all is pending must not invalidate
    // its empty selection token if no selected ID was removed.
    await navigate('/remove-during-select')
    const selecting = listings.at(-1)
    selecting.pause = true
    await first.click()
    await page.keyboard.press('ControlOrMeta+a')
    await expect.poll(() => !!selecting.release).toBe(true)
    await page.evaluate(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      panel.refreshAfterRemoval([{ path: panel.state.remotePath, name: 'other' }])
    })
    await expect.poll(() => selecting.closed).toBe(true)
    selecting.release()
    await expect.poll(selectionSize).toBe(720)

    // Finish a removal after a refresh has already captured the old rows.
    await navigate('/removed')
    await first.click()
    const holdListing = async destination => {
      await page.evaluate(destination => {
        const panel = window.refs.get('sftp-' + window.store.activeTabId)
        const read = panel.sftp.listPage
        window.releaseListing = null
        panel.sftp.listPage = async (...args) => {
          panel.sftp.listPage = read
          const snapshot = await read(...args)
          return new Promise(resolve => { window.releaseListing = () => resolve(snapshot) })
        }
        if (destination) panel.navigate('remote', destination, 'file-000001')
        else panel.remoteList()
      }, destination)
      await page.waitForFunction(() => !!window.releaseListing)
    }
    await holdListing()
    removed = true
    await page.evaluate(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      panel.refreshAfterRemoval(panel.getSelectedFiles())
      window.releaseListing()
    })
    await expect(first).toHaveAttribute('title', 'file-000002')
    expect(await selectionSize()).toBe(0)
    removed = false
    await navigate('/before-delete')
    await navigate('/removed')
    await first.click()
    await page.evaluate(() => {
      const pane = window.refs.get('sftp-' + window.store.activeTabId)
      pane.confirmDelete = async () => true
    })
    await page.keyboard.press('Delete')
    await expect(first).toHaveAttribute('title', 'file-000002')
    await expect(more).toContainText('200+')
    expect(listings.at(-1).sent).toBe(200)

    // A completion for the previous directory should clear its history
    // target without replacing the currently displayed listing.
    const removedInBackground = await page.evaluate(async () => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      const file = panel.state.remote[0]
      panel.histories.remote.remember(file.path, file.name)
      await panel.navigate('remote', '/elsewhere')
      return file
    })
    await expect(address).toHaveValue('/elsewhere')
    await page.evaluate(file => window.refs.get('sftp-' + window.store.activeTabId).refreshAfterRemoval([file]), removedInBackground)
    await pane.getByRole('button', { name: 'History', exact: true }).click()
    await expect(pane.getByRole('button', { name: '/removed', exact: true })).toBeVisible()
    await address.press('Escape')

    // The mutation may finish while returning to the original directory,
    // after its listing was captured but before it reaches the renderer.
    removed = false
    await holdListing('/removed')
    removed = true
    await page.evaluate(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      panel.refreshAfterRemoval([{ path: '/removed', name: 'file-000001' }])
      window.releaseListing()
    })
    await expect(first).toHaveAttribute('title', 'file-000002')
    await expect(more).toContainText('200+')
    expect(await selectionSize()).toBe(0)

    // Another client may have removed the file first. Refresh on failure
    // too, so the stale row does not remain selected.
    await navigate('/already-gone')
    await first.click()
    await page.keyboard.press('Delete')
    await expect(first).toHaveAttribute('title', 'file-000002')
    await expect.poll(selectionSize).toBe(0)
    await dismissError('No such file or directory')

    // A changed filter cancels pending Select all. Copy and Delete must
    // never consume the previous selection while the rest is in flight.
    await navigate('/deferred')
    const deferred = listings.at(-1)
    deferred.pause = true
    await first.click()
    await page.keyboard.type('001')
    await expect.poll(() => !!deferred.release).toBe(true)
    await page.evaluate(() => {
      window.pre.writeClipboard = text => { window.copied = text }
      const pane = window.refs.get('sftp-' + window.store.activeTabId)
      pane.confirmDelete = async () => {
        window.deleteAttempted = true
        return false
      }
    })
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    await page.keyboard.press('Delete')
    await page.keyboard.press('Escape')
    deferred.pause = false
    deferred.release()
    await expect(more).toHaveCount(0)
    expect(await page.evaluate(() => [
      window.copied, window.deleteAttempted,
      window.refs.get('sftp-' + window.store.activeTabId).state.selectedFiles.size
    ])).toEqual([undefined, undefined, 0])

    // A failed continuation invalidates its cursor. Select all must
    // still clear the previously selected (now filtered out) row.
    await navigate('/failed')
    listings.at(-1).fail = true
    await first.click()
    await page.keyboard.type('720')
    await expectRetry()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    await page.keyboard.press('Delete')
    expect(await page.evaluate(() => [
      window.copied, window.deleteAttempted,
      window.refs.get('sftp-' + window.store.activeTabId).state.selectedFiles.size
    ])).toEqual([undefined, undefined, 0])
    await more.press('Space')
    await expect(first).toHaveAttribute('title', 'file-000720')

    // Navigation by keyboard wraps at the directory boundaries, not at
    // the last item that has arrived while a page is in flight.
    await navigate('/keys')
    const keys = listings.at(-1)
    keys.pause = true
    await scroll()
    await expect.poll(() => !!keys.release).toBe(true)
    await pane.locator('.real-file-item[title="file-000200"]').click()
    const checkPendingMove = async () => {
      await page.keyboard.press('ControlOrMeta+c')
      await page.keyboard.press('Delete')
      expect(await page.evaluate(() => [window.copied, window.deleteAttempted])).toEqual([undefined, undefined])
    }
    await page.keyboard.press('ArrowDown')
    await checkPendingMove()
    keys.pause = false
    keys.release()
    const selected = pane.locator('.selected.real-file-item')
    // Only one more row is visible, so prefetch reaches EOF. Both
    // subsequent pages start with a dangling link still awaiting STAT.
    await expect.poll(() => failedStats.length).toBe(2)
    await expect(more).toHaveCount(0)
    await checkPendingMove()
    failedStats.shift()()
    await expect(pane.locator('.real-file-item[title="file-000201"]')).toHaveCount(0)
    await expect(selected).toHaveAttribute('title', 'file-000200')
    await checkPendingMove()
    failedStats.pop()()
    await expect(selected).toHaveAttribute('title', 'file-000502')

    // A regular destination must not wait for an unrelated link.
    await navigate('/keys-regular')
    const regular = listings.at(-1)
    regular.pause = true
    await scroll()
    await expect.poll(() => !!regular.release).toBe(true)
    await pane.locator('.real-file-item[title="file-000200"]').click()
    await page.keyboard.press('ArrowDown')
    regular.pause = false
    regular.release()
    await expect.poll(() => failedStats.length).toBe(3)
    await expect(selected).toHaveAttribute('title', 'file-000201')
    await page.keyboard.press('ArrowDown')
    await checkPendingMove()
    failedStats.shift()()
    await expect(selected).toHaveAttribute('title', 'file-000203')
    failedStats.shift()()
    await page.waitForFunction(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      return panel.bufferedLinks.has(panel.state.remote.find(file => file.name === 'file-000204'))
    })
    await page.keyboard.press('ArrowDown')
    await expect(selected).toHaveAttribute('title', 'file-000205')
    failedStats.pop()()

    // Do not wrap onto a dangling link while the last page is resolving.
    await navigate('/wrap-link')
    await first.click()
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => failedStats.length).toBe(1)
    await checkPendingMove()
    failedStats.pop()()
    await expect(selected).toHaveAttribute('title', 'file-000719')
    await page.keyboard.press('ControlOrMeta+c')
    expect(await page.evaluate(() => window.copied)).toBe('remote:/wrap-link/file-000719')

    await page.evaluate(() => { delete window.copied })
    await navigate('/wrap-retry')
    await first.click()
    listings.at(-1).fail = true
    await page.keyboard.press('ArrowUp')
    await expectRetry()
    await more.click()
    await expect.poll(() => failedStats.length).toBe(1)
    await expect(selected).toHaveAttribute('title', 'file-000001')
    await checkPendingMove()
    failedStats.pop()()
    await expect(selected).toHaveAttribute('title', 'file-000349')

    await navigate('/wrap')
    await first.click()
    await page.keyboard.press('ArrowUp')
    await expect(selected).toHaveAttribute('title', 'file-000720')

    // Retry a failed Select all only if it is still the current action.
    for (const action of ['original', 'repeat', 'replace', 'filter']) {
      await navigate('/retry-select-' + action)
      listings.at(-1).fail = true
      await first.click()
      await page.keyboard.press('ControlOrMeta+a')
      await expectRetry()
      if (action === 'replace') await pane.locator('.real-file-item[title="file-000002"]').click()
      if (action === 'repeat') await page.keyboard.press('ControlOrMeta+a')
      if (action === 'filter') {
        await page.keyboard.type('001')
        await page.keyboard.press('Escape')
      }
      await more.click()
      if (action === 'filter') {
        await expect(more).toContainText('500+')
        await expect.poll(selectionSize).toBe(0)
      } else if (action === 'replace') {
        await expect(more).toContainText('500+')
        await expect(selected).toHaveAttribute('title', 'file-000002')
      } else {
        await expect.poll(selectionSize).toBe(720)
      }
    }

    await navigate('/expand')
    listings.at(-1).fail = true
    await more.press('Enter')
    await expectRetry()
    await more.click()
    await expect(more).toHaveCount(0)
    const expanded = listings.at(-1)
    expect(expanded.sent).toBe(720)
    await expect.poll(() => expanded.closed).toBe(true)

    // A same-path refresh with no selected file should keep the viewport.
    await navigate('/scroll-refresh')
    await scroll()
    await expect(more).toContainText('500+')
    await scroll()
    await expect(more).toContainText('800+')
    await scroll()
    await expect(more).toContainText('1100+')
    await pane.locator('.sftp-table-content').evaluate(el => { el.scrollTop = 1000 * 36 })
    const middle = pane.locator('.real-file-item[title="file-001001"]')
    await expect(middle).toBeInViewport()
    const prior = listings.at(-1)
    pauseHistory = true
    await address.press('Enter')
    await expect.poll(() => !!listings.at(-1).release).toBe(true)
    await expect(middle).toBeInViewport()
    expect(prior.closed).toBeFalsy()
    pauseHistory = false
    listings.at(-1).pause = false
    listings.at(-1).release()
    await expect.poll(() => listings.at(-1).sent).toBe(1100)
    await expect(more).not.toHaveClass(/ant-btn-loading/)
    await expect(more).toContainText('1100+')
    await expect(middle).toBeInViewport()
    await expect.poll(() => prior.closed).toBe(true)
    await expect.poll(() => pane.locator('.sftp-table-content').evaluate(el => el.scrollTop)).toBe(36000)

    // A refresh at the top can replace the listing while a boundary
    // move is waiting for a row beyond the new first page.
    await navigate('/move-refresh')
    await scroll()
    await expect(more).toContainText('500+')
    const moving = listings.at(-1)
    moving.pause = true
    await scroll()
    await expect.poll(() => !!moving.release).toBe(true)
    await pane.locator('.real-file-item[title="file-000500"]').click()
    await page.keyboard.press('ArrowDown')
    await pane.locator('.sftp-table-content').evaluate(el => { el.scrollTop = 0 })
    await page.evaluate(() => window.refs.get('sftp-' + window.store.activeTabId).remoteList())
    await expect.poll(() => moving.closed).toBe(true)
    moving.release()
    await expect(selected).toHaveAttribute('title', 'file-000501')

    // A transfer can reclaim the idle handle. Resume automatically and
    // leave manual Retry available if opening the directory also fails.
    for (const fail of [false, true]) {
      await navigate('/reclaim-' + fail)
      await first.click()
      await page.evaluate(fail => {
        const client = window.refs.get('sftp-' + window.store.activeTabId).sftp
        const listPage = client.listPage
        client.listPage = async (...args) => {
          if (args[1]) return { restart: true }
          client.listPage = listPage
          if (fail) throw new Error('reopen failed')
          return listPage(...args)
        }
      }, fail)
      await scroll()
      if (fail) {
        await expectRetry('reopen failed')
        await more.click()
      }
      await expect(more).toContainText('500+')
      await expect.poll(selectionSize).toBe(1)
      await expect(pane.locator('.real-file-item[title="file-000200"]')).toBeInViewport()
    }

    await navigate('/scroll-retry')
    await scroll()
    await expect(more).toContainText('500+')
    listings.at(-1).fail = true
    await scroll()
    await expectRetry()
    const position = () => pane.locator('.sftp-table-content').evaluate(el => el.scrollTop)
    const beforeRetry = await position()
    await more.click()
    await expect(more).toHaveCount(0)
    expect(await position()).toBeGreaterThanOrEqual(beforeRetry - 36)
    await expect(pane.locator('.real-file-item[title="file-000500"]')).toBeInViewport()
    expect(listings.at(-1).sent).toBe(720)

    // An item deleted while its selection is being restored must not
    // trigger an exhaustive search on the next refresh.
    await navigate('/pending-removal')
    await scroll()
    await expect(more).toContainText('500+')
    await pane.locator('.real-file-item[title="file-000201"]').click()
    await pane.locator('.sftp-table-content').evaluate(el => { el.scrollTop = 0 })
    pauseHistory = true
    await address.press('Enter')
    await expect.poll(() => !!listings.at(-1).release).toBe(true)
    const pendingRemoval = listings.at(-1)
    pauseHistory = false
    await page.evaluate(() => {
      const panel = window.refs.get('sftp-' + window.store.activeTabId)
      panel.refreshAfterRemoval([{ path: panel.state.remotePath, name: 'file-000201' }])
    })
    await expect.poll(() => pendingRemoval.closed).toBe(true)
    pendingRemoval.release()
    await expect(more).not.toHaveClass(/ant-btn-loading/)
    await expect(more).toContainText('200+')
    expect(await selectionSize()).toBe(0)

    // A refresh must publish a cross-page selection atomically, even if
    // its continuation fails and has to be retried.
    await navigate('/multi')
    await first.click()
    await scroll()
    await expect(more).toContainText('500+')
    await pane.locator('.real-file-item[title="file-000201"]').click({ modifiers: ['ControlOrMeta'] })
    expect(await selectionSize()).toBe(2)
    await pane.locator('.sftp-table-content').evaluate(el => { el.scrollTop = 0 })
    pauseHistory = true
    await address.press('Enter')
    await expect.poll(() => !!listings.at(-1).release).toBe(true)
    expect(await selectionSize()).toBe(0)
    pauseHistory = false
    listings.at(-1).fail = true
    listings.at(-1).release()
    await expectRetry()
    await more.click()
    await expect.poll(selectionSize).toBe(2)
    expect(await position()).toBe(0)

    // A surviving selection must not keep a missing history target alive.
    const historyItem = () => page.evaluate(() => window.refs.get('sftp-' + window.store.activeTabId)
      .histories.remote.read().find(entry => entry.path === '/multi')?.item)
    expect(await historyItem()).toBe('file-000201')
    missingMulti = true
    await address.press('Enter')
    await expect.poll(selectionSize).toBe(1)
    await expect(selected).toHaveAttribute('title', 'file-000001')
    expect(await historyItem()).toBeUndefined()

    // A background refresh also validates history at EOF, without
    // taking selection away from the local pane or forcing an early scan.
    await first.click()
    const local = page.locator('.session-current .sftp-local-section .real-file-item[title="Documents"]')
    await local.click()
    expect(await historyItem()).toBe('file-000001')
    missingFirst = true
    await page.evaluate(() => window.refs.get('sftp-' + window.store.activeTabId).remoteList())
    await expect(more).toContainText('200+')
    expect(listings.at(-1).sent).toBe(200)
    await more.click()
    await expect(more).toHaveCount(0)
    await expect(local).toHaveClass(/selected/)
    expect(await historyItem()).toBeUndefined()

    // Return to a selection that is outside the first page. Read only
    // enough to restore it, then continue scrolling from that same handle.
    await navigate('/history')
    await scroll()
    await expect(more).toContainText('500+')
    const row = pane.locator('.real-file-item[title="file-000201"]')
    await row.click()
    await navigate('/other')
    await local.click()
    await expect(local).toHaveClass(/selected/)
    pauseHistory = true
    await pane.getByRole('button', { name: 'History', exact: true }).click()
    await pane.getByRole('button', { name: '/history file-000201', exact: true }).click()
    await expect.poll(() => !!listings.at(-1).release).toBe(true)
    await expect(local).not.toHaveClass(/selected/)
    await page.keyboard.press('ControlOrMeta+c')
    expect(await page.evaluate(() => window.copied)).toBeUndefined()
    pauseHistory = false
    listings.at(-1).pause = false
    listings.at(-1).release()
    await expect(row).toHaveClass(/selected/)
    await expect(row).toBeInViewport()
    expect(listings.at(-1).sent).toBe(500)

    // Retry can include the target in its replayed prefix. It must still
    // scroll the restored file into view before shortcuts can act on it.
    await navigate('/away')
    brokenLinks = true
    pauseHistory = true
    await pane.getByRole('button', { name: 'History', exact: true }).click()
    await pane.getByRole('button', { name: '/history file-000201', exact: true }).click()
    await expect.poll(() => !!listings.at(-1).release).toBe(true)
    pauseHistory = false
    listings.at(-1).fail = true
    listings.at(-1).release()
    await expectRetry()
    await expect.poll(() => failedStats.length).toBe(50)
    for (const fail of failedStats.splice(0)) fail()
    await more.click()
    await expect(row).toHaveClass(/selected/)
    await expect(row).toBeInViewport()
    await expect.poll(() => failedStats.length).toBe(50)
    for (const fail of failedStats.splice(0)) fail()
    await expect(more).toContainText('450+')
    await expect(row).toBeInViewport()
    await scroll()
    await expect(more).toHaveCount(0)
    await scroll()
    await expect(pane.locator('.real-file-item').last()).toHaveAttribute('title', 'file-000720')
  } finally {
    await app?.close()
    server.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
