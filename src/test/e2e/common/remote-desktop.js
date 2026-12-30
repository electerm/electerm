const { _electron: electron, expect } = require('@playwright/test')
const { buildLaunchOptions } = require('./launch-options')
const { tryBind } = require('../../../app/lib/free-port')
const extendClient = require('./client-extend')
const e = require('./lang')

async function checkRemoteHelp (page, container) {
  const url = 'https://github.com/electerm/electerm/wiki/Electerm-Remote'
  await page.evaluate(() => {
    window.pre.openExternal = href => { window.remoteHelpUrl = href }
  })
  const help = page.locator(container).getByRole('img', { name: 'question-circle' })
  const link = page.getByRole('tooltip').locator(`a[href="${url}"]`)
  await expect(async () => {
    await help.hover()
    await link.click({ timeout: 1200 })
  }).toPass({ timeout: 5000 })
  expect(await page.evaluate(() => window.remoteHelpUrl)).toBe(url)
}

async function mockClipboard (page) {
  // Keep test passwords off the system clipboard.
  await page.evaluate(() => {
    window.pre.writeClipboard = text => { window.copiedPassword = text }
    window.pre.readClipboard = window.pre.readClipboardSync = () => window.copiedPassword || ''
    window.addEventListener('copy', event => {
      if (!event.isTrusted || event.defaultPrevented) return
      event.preventDefault()
      const { value, selectionStart, selectionEnd } = event.target
      window.copiedPassword = value?.slice(selectionStart, selectionEnd)
    })
  })
}

async function quickConnect (page, link, typeAddress = false) {
  const button = page.locator('.sidebar-bar .anticon-thunderbolt')
  await button.click()
  const input = page.locator('.ant-popover:visible input')
  const address = link.slice(link.indexOf('@') + 1)
  if (typeAddress) {
    await input.fill(link.slice(0, link.indexOf('@') + 1))
    await input.pressSequentially(address.slice(0, -1) + '0')
    await input.press('Backspace')
    await input.pressSequentially(address.slice(-1))
  } else {
    // Exercise the input context menu with the invitation off the OS clipboard.
    await page.evaluate(link => {
      window.pre.readClipboard = window.pre.readClipboardSync = () => link
    }, link)
    await input.click({ button: 'right' })
    await page.getByRole('menuitem', { name: e('paste') }).click()
  }
  await expect(input).toHaveValue('electerm-remote://:********@' + address)
  if (address.includes('?encodedUserInfo=1')) {
    // A corrected host and port can replace the whole suffix, including
    // the flag describing how to decode the hidden static password.
    await input.evaluate(el => el.setSelectionRange(el.value.indexOf('@') + 1, el.value.length))
    await page.keyboard.insertText(address.split('?')[0])
    await expect(input).toHaveValue('electerm-remote://:********@' + address.split('?')[0])
    await mockClipboard(page)
    await input.selectText()
    await input.press('ControlOrMeta+c')
    expect(await page.evaluate(() => window.copiedPassword)).toBe(link)
  }
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await button.click()
}

// Exercise both desktop processes, password authentication, the display permission
// handler, WebRTC and the input adapter. Only capture the test app's own tab.
module.exports = async function remoteDesktop () {
  const port = await tryBind(0)
  const host = await electron.launch(buildLaunchOptions())
  let viewer
  try {
    const sharing = await host.firstWindow()
    await sharing.waitForFunction(() => window.store?.configLoaded)
    await host.evaluate(({ app, screen }) => {
      const lib = name => process.mainModule.require(app.getAppPath() + '/lib/' + name)
      lib('remote-signaling').addresses = () => ['127.0.0.1']
      const platform = lib('remote-platform')
      const prepare = platform.prepareControl
      platform.prepareControl = (owner, robot, stop) => {
        const display = screen.getPrimaryDisplay()
        const testScreen = new (process.mainModule.require('node:events').EventEmitter)()
        testScreen.getPrimaryDisplay = () => display
        testScreen.getAllDisplays = () => [display]
        return prepare(owner, robot, stop, {
          screen: testScreen,
          desktopCapturer: { getSources: async () => [owner.mainFrame] }
        })
      }
      global.inputs = []
      platform.hostInput = () => ({
        setMouseDelay () {},
        setKeyboardDelay () {},
        updateScreenMetrics () {},
        moveMouse: (...args) => global.inputs.push(['move', ...args]),
        dragMouse: (...args) => global.inputs.push(['drag', ...args]),
        mouseClick: (...args) => global.inputs.push(['click', ...args]),
        mouseToggle: (...args) => global.inputs.push(['button', ...args]),
        keyToggle: (key, state) => global.inputs.push(['key', key, state]),
        scrollMouse: () => global.inputs.push(['wheel'])
      })
    })
    await sharing.evaluate(() => {
      Object.defineProperty(navigator, 'keyboard', {
        value: { getLayoutMap: async () => new Map([['KeyY', 'z']]) }
      })
      const devices = navigator.mediaDevices
      const capture = devices.getDisplayMedia.bind(devices)
      devices.getDisplayMedia = async options => {
        const stream = await capture(options)
        window.testTrack = stream.getVideoTracks()[0]
        return stream
      }
    })
    const bar = sharing.locator('.sidebar-bar')
    const remote = bar.getByRole('button', { name: 'Electerm Remote' })
    const hostCount = remote.locator('.ant-badge-count')
    const waitingDot = remote.locator('.ant-badge-dot.ant-badge-color-yellow')
    await expect(hostCount).toHaveAttribute('title', '0')
    await expect(waitingDot).toHaveCount(0)
    await expect(bar.locator('.anticon-picture')).toHaveCount(0)
    await expect(bar.locator('.control-icon-wrap:has(.anticon-thunderbolt) + .control-icon-wrap')).toHaveAttribute('title', 'Electerm Remote · Ready (0)')
    extendClient(sharing, host)
    await sharing.newConnection()
    await sharing.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
    await sharing.locator('#electerm-remote-form').getByRole('button', { name: 'Electerm Remote Host' }).click()
    await expect(sharing.locator('.preferences-nav [aria-current=page]')).toHaveText('Electerm Remote')
    await expect(remote).toHaveAccessibleName('Electerm Remote · Ready (0)')
    await checkRemoteHelp(sharing, '.remote-settings .preferences-header')
    const hostSessions = sharing.locator('#remote-sessions')
    await expect(hostSessions).toContainText(e('notFoundContent'))
    const startup = sharing.getByRole('switch', { name: 'Start listening when Electerm opens' })
    await expect(startup).not.toBeChecked()
    const visiblePassword = sharing.getByLabel('Temporary password', { exact: true })
    await expect(visiblePassword).toHaveJSProperty('type', 'text')
    await expect(visiblePassword).toHaveValue(/^[a-zA-Z0-9_-]{16}$/)
    const temporary = await visiblePassword.inputValue()
    const tempLabel = e('quickConnect') + ' · Temporary password'
    const invitations = sharing.locator('.remote-settings .remote-quick-connect')
    const tempLink = sharing.getByLabel(tempLabel, { exact: true })
    const copyTempLink = sharing.getByRole('button', { name: e('copy') + ' · ' + tempLabel })
    // After a network change, the saved address may be unavailable. Edit
    // the port first, then choose a new interface without starting yet.
    await sharing.evaluate(() => { window.store.remoteHost.preferences.host = '192.168.1.91' })
    await expect(tempLink).toHaveCount(0)
    await sharing.getByLabel(e('port'), { exact: true }).fill(String(port))
    await sharing.locator('.remote-address .ant-select').click()
    await sharing.locator('.ant-select-item-option').getByText('127.0.0.1', { exact: true }).click()
    const suffix = '@127.0.0.1:' + port
    await expect(tempLink).toHaveValue('electerm-remote://:' + temporary + suffix)
    const saved = () => sharing.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'preferences'))
    const lan = { network: 'lan', customServer: '', host: '127.0.0.1', port, autoStart: false }
    await expect.poll(saved).toEqual(lan)
    await sharing.getByText('Start sharing', { exact: true }).click()
    await expect(sharing.locator('.remote-code')).toHaveText('127.0.0.1:' + port)
    await expect(sharing.locator('.remote-settings [role=status]')).toHaveText('Waiting for connection')
    await expect(visiblePassword).toHaveValue(temporary)
    await sharing.locator('.close-setting-wrap-icon').click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(waitingDot).toBeVisible()

    // An outgoing session changes the count while the host keeps listening.
    await sharing.evaluate(() => {
      window.store.remoteSessions.push({ id: 'outgoing', incoming: false, address: '127.0.0.1', connectedAt: Date.now() })
    })
    await expect(hostCount).toHaveAttribute('title', '1')
    await expect(remote.locator('.ant-badge-dot')).toHaveCount(0)
    await sharing.evaluate(() => { window.store.remoteSessions.pop() })
    await expect(waitingDot).toBeVisible()

    viewer = await electron.launch(buildLaunchOptions())
    const page = await viewer.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    extendClient(page, viewer)
    await page.newConnection()
    await page.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
    await checkRemoteHelp(page, '#electerm-remote-form .ant-form-item-label')
    const address = page.locator('#electerm-remote-form_host')
    const actions = page.locator('#electerm-remote-form .bf-actions')
    await address.fill('203.0.113.1')
    await actions.getByText(e('connect'), { exact: true }).click()
    await expect(address).toHaveAttribute('aria-invalid', 'true')
    await address.fill('127.0.0.1')
    await page.locator('#electerm-remote-form_port').fill(String(port))
    await page.locator('.ant-select:has(#electerm-remote-form_videoQuality)').click()
    await page.locator('.ant-select-item-option').getByText(/720p/).click()
    await page.getByRole('switch', { name: 'Ctrl ⇄ Cmd' }).click()
    await actions.locator('.ant-btn-primary').click()
    await expect.poll(() => page.evaluate(port => window.store.bookmarks.some(item =>
      item.type === 'electerm-remote' && item.host === '127.0.0.1' && item.port === port
    ), port)).toBe(true)
    const prompt = page.getByLabel(e('loginPassword'))
    const viewerCount = page.locator('.remote-host-button .ant-badge-count')
    await prompt.fill('incorrect password')
    await prompt.press('Enter')
    await expect(page.locator('.remote-wait')).toContainText('Authentication failed', { timeout: 15000 })
    await expect(hostCount).toHaveCount(0)
    await expect(viewerCount).toHaveAttribute('title', '0')
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    expect(await sharing.evaluate(() => !!window.testTrack)).toBe(false)
    await sharing.waitForFunction(() => !navigator.userActivation.isActive)
    await prompt.fill(temporary)
    await page.locator('.remote-wait').getByText(e('retry'), { exact: true }).click()
    const video = page.locator('video.remote-video')
    await expect(video).toBeVisible({ timeout: 20000 })
    expect(await page.evaluate(() => window.store.moveTabToNewWindow(window.store.activeTabId))).toBe(false)
    expect(viewer.windows()).toHaveLength(1)
    await expect(video).toBeVisible()
    await expect(hostCount).toHaveAttribute('title', '1')
    await expect(waitingDot).toHaveCount(0)
    await expect(viewerCount).toHaveAttribute('title', '1')
    await expect(page.locator('.remote-host-button')).toHaveAccessibleName('Electerm Remote · Ready (1)')
    await expect(page.locator('.control-icon-wrap:has(.remote-host-button)')).toHaveAttribute('title', 'Electerm Remote · Ready (1)')
    await expect.poll(() => video.evaluate(el => el.videoWidth), { timeout: 10000 }).toBeGreaterThan(0)
    await expect(remote).toHaveAccessibleName('Electerm Remote · Sharing desktop (1)')
    await expect(sharing.locator('.remote-sharing')).toHaveCount(0)
    // A simulated host lock leaves the same session running. The test
    // capture and input adapters below continue to supply video and input.
    const sessionId = await sharing.evaluate(() => window.store.remoteSessions[0].id)
    await host.evaluate(({ powerMonitor }) => { powerMonitor.emit('lock-screen') })
    expect(await sharing.evaluate(() => window.store.remoteSessions[0]?.id)).toBe(sessionId)
    expect(await sharing.evaluate(() => window.testTrack.enabled && window.testTrack.readyState === 'live')).toBe(true)
    const quality = page.locator('.remote-session-control-right .ant-select')
    const constraints = () => sharing.evaluate(() => window.testTrack.getConstraints())
    await expect(quality).toContainText('720p')
    expect(await constraints()).toMatchObject({ height: { max: 720 }, frameRate: { max: 15 } })
    await quality.click()
    await page.locator('.ant-select-item-option').getByText(/4K/).click()
    await expect(quality).toContainText('4K')
    expect(await constraints()).toMatchObject({ height: { max: 2160 }, frameRate: { max: 30 } })
    expect(await page.evaluate(() => window.store.currentTab.videoQuality)).toBe('low')
    await video.click()
    await page.keyboard.press('KeyA')
    await page.keyboard.press('KeyY')
    await page.mouse.wheel(0, 100)
    const inputs = () => host.evaluate(() => global.inputs)
    await expect.poll(inputs).toContainEqual(['wheel'])
    expect(await inputs()).toEqual(expect.arrayContaining([
      ['button', 'down', 'left'], ['button', 'up', 'left'],
      ['key', 'a', 'down'], ['key', 'a', 'up'],
      ['key', 'z', 'down'], ['key', 'z', 'up']
    ]))
    await page.keyboard.press('Meta+c')
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await inputs()).filter(([type]) => type === 'key').slice(-8)).toEqual([
      ['key', 'control', 'down'], ['key', 'c', 'down'], ['key', 'c', 'up'], ['key', 'control', 'up'],
      ['key', 'command', 'down'], ['key', 'v', 'down'], ['key', 'v', 'up'], ['key', 'command', 'up']
    ])
    await page.mouse.down({ button: 'left' })
    await page.mouse.down({ button: 'right' })
    await page.mouse.up({ button: 'left' })
    await page.mouse.up({ button: 'right' })
    await page.keyboard.down('Shift')
    await expect.poll(inputs).toContainEqual(['key', 'shift', 'down'])
    expect((await inputs()).filter(([type]) => type === 'button').slice(-4)).toEqual([
      ['button', 'down', 'left'], ['button', 'down', 'right'],
      ['button', 'up', 'left'], ['button', 'up', 'right']
    ])
    await remote.click()
    await sharing.getByText('Stop sharing', { exact: true }).click()
    await expect(video).toBeHidden()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Ready (0)')
    await expect(hostCount).toHaveAttribute('title', '0')
    await expect(viewerCount).toHaveAttribute('title', '0')
    expect(await inputs()).toContainEqual(['key', 'shift', 'up'])
    await page.keyboard.up('Shift')
    expect(await sharing.evaluate(() => window.testTrack.readyState)).toBe('ended')
    expect(await tryBind(port)).toBe(port)

    // The mock input adapter remains installed in the main process.
    const password = 'static-test-@:/?#%3F+值'
    await sharing.getByLabel('Static password', { exact: true }).fill(password)
    await sharing.getByText(e('savePassword'), { exact: true }).click()
    const onlyStatic = sharing.getByRole('radio', { name: 'Static password', exact: true })
    const both = sharing.getByRole('radio', { name: 'Static password + Temporary password' })
    await expect(onlyStatic).toBeChecked()
    await expect(sharing.locator('#remote-static-password')).toHaveValue('')
    await expect(invitations).toHaveCount(0)
    await both.click()
    await expect(both).toBeChecked()
    await expect(tempLink).toBeVisible()
    await expect(invitations).toHaveCount(1)
    await startup.click()
    await expect.poll(saved).toEqual({ ...lan, autoStart: true })
    // Auto-start may run after the lock-screen event has already fired.
    await host.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleState = () => 'locked' })
    await sharing.reload()
    await expect.poll(() => sharing.evaluate(() => window.store?.remoteHost.error)).toContain('Unlock the desktop')
    expect(await tryBind(port)).toBe(port)
    // The OS can unlock before Electerm finishes its own login.
    await host.evaluate(({ app, powerMonitor }) => {
      powerMonitor.getSystemIdleState = () => 'active'
      process.mainModule.require(app.getAppPath() + '/lib/glob-state').set('remoteLockedAtStartup', true)
    })
    await sharing.reload()
    await expect.poll(() => sharing.evaluate(() => window.store?.remoteHost.error)).toContain('locked at startup')
    expect(await tryBind(port)).toBe(port)
    await remote.click()
    await expect(startup).toBeChecked()
    await sharing.getByText('Start sharing', { exact: true }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await sharing.getByText('Stop listening', { exact: true }).click()
    await host.evaluate(({ app }) => {
      process.mainModule.require(app.getAppPath() + '/lib/glob-state').set('remoteLockedAtStartup', false)
    })
    await sharing.reload()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    // Auto-start accepts a saved password with no interaction on the host.
    await page.newConnection()
    await page.locator('.bf-types').getByText('Electerm Remote', { exact: true }).click()
    await address.fill('203.0.113.1')
    await actions.getByText(e('save'), { exact: true }).click()
    await expect(address).toHaveAttribute('aria-invalid', 'true')
    await address.fill('127.0.0.1')
    await page.locator('#electerm-remote-form_port').fill(String(port))
    await page.locator('#electerm-remote-form_title').fill('Office_127.0.0.1_backup')
    await page.locator('#electerm-remote-form_password').fill(password)
    await actions.locator('.ant-btn-primary').click()
    await expect(hostCount).toHaveAttribute('title', '1', { timeout: 20000 })
    // The second bookmark keeps the default mapping. Ctrl was already
    // pressed outside the video, so only C arrives with the modifier flag.
    const activeVideo = page.locator('video.remote-video:visible')
    await expect(activeVideo).toBeVisible()
    await page.keyboard.down('Control')
    await activeVideo.focus()
    await page.keyboard.press('c')
    await page.keyboard.up('Control')
    await expect.poll(async () => (await inputs()).filter(([type]) => type === 'key').slice(-4)).toEqual([
      ['key', 'control', 'down'], ['key', 'c', 'down'], ['key', 'c', 'up'], ['key', 'control', 'up']
    ])
    // Simulate a slow host preparing the next listener as the connected tab reloads.
    await host.evaluate(({ app }) => {
      const signaling = process.mainModule.require(app.getAppPath() + '/lib/remote-signaling')
      const create = signaling.createSignaling
      signaling.createSignaling = (...args) => {
        signaling.createSignaling = create
        const link = create(...args)
        const listen = link.listen
        link.listen = async credentials => {
          await new Promise(resolve => setTimeout(resolve, 800))
          return listen(credentials)
        }
        return link
      }
    })
    const reloaded = await page.evaluate(() => window.store.reloadTab(window.store.activeTabId).id)
    await expect.poll(() => page.evaluate(id => {
      return window.store.remoteSessions.some(session => session.tabId === id)
    }, reloaded), { timeout: 15000 }).toBe(true)
    // End the session from the viewer's list without closing the tab.
    const viewerRemote = page.locator('.sidebar-bar .remote-host-button')
    const viewerSessions = page.locator('#remote-sessions')
    const tabTitle = page.locator('.tab.active-all .tab-title-text')
    await page.evaluate(() => window.store.setConfig({ hideIP: true }))
    await expect(page.locator('.remote-session-control-left:visible')).toHaveText('127.0.*.*:' + port)
    await expect(tabTitle).toContainText('Office_127.0.*.*_backup')
    await viewerRemote.click()
    await expect(viewerSessions.getByRole('listitem')).toContainText('Outgoing · 127.0.*.*:' + port)
    await expect(viewerSessions.getByRole('listitem')).toContainText('Office_127.0.*.*_backup')
    await page.evaluate(() => window.store.setConfig({ hideIP: false }))
    await expect(viewerSessions.getByRole('listitem')).toContainText('Outgoing · 127.0.0.1:' + port)
    await expect(viewerSessions.getByRole('listitem')).toContainText('Office_127.0.0.1_backup')
    await expect(tabTitle).toContainText('Office_127.0.0.1_backup')
    await expect(viewerSessions.locator('time')).toHaveAttribute('datetime', /T/)
    await expect(viewerSessions.getByRole('button')).toHaveCount(1)
    await viewerSessions.getByRole('button', { name: e('disconnect') }).click()
    await expect(viewerSessions).toContainText(e('notFoundContent'))
    await expect(viewerCount).toHaveAttribute('title', '0')
    await page.locator('.close-setting-wrap-icon').click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(waitingDot).toBeVisible()
    await remote.click()
    await expect(sharing.locator('.remote-code')).toHaveText('127.0.0.1:' + port)
    await expect(startup).toBeChecked()
    await expect(both).toBeChecked()
    await expect(both).toBeDisabled()
    const retry = page.locator('.remote-wait:visible')
    await expect(visiblePassword).toHaveValue(/^[a-zA-Z0-9_-]{16}$/)
    const reusable = await visiblePassword.inputValue()
    await mockClipboard(sharing)
    const clipboard = () => sharing.evaluate(() => window.copiedPassword)
    const copyPassword = sharing.getByRole('button', { name: e('copy') + ' · Temporary password' })
    await copyPassword.click()
    expect(await clipboard()).toBe(reusable)
    const invitation = 'electerm-remote://:' + reusable + suffix
    await expect(tempLink).toHaveValue(invitation)
    await expect(invitations).toHaveCount(1)
    await sharing.evaluate(() => window.store.setConfig({ hideIP: true }))
    const maskedSuffix = '@127.0.*.*:' + port
    await expect(tempLink).toHaveValue('electerm-remote://:' + reusable + maskedSuffix)
    await expect(sharing.locator('.remote-address')).toContainText('127.0.*.*')
    await expect(sharing.locator('.remote-address [title="127.0.0.1"]')).toHaveCount(0)
    await tempLink.selectText()
    await tempLink.press('ControlOrMeta+c')
    await expect.poll(clipboard).toBe(invitation)
    await tempLink.evaluate(el => el.setSelectionRange(el.value.indexOf('@') + 1, el.value.length))
    await tempLink.press('ControlOrMeta+c')
    await expect.poll(clipboard).toBe(maskedSuffix.slice(1))
    await tempLink.selectText()
    await tempLink.click({ button: 'right' })
    await sharing.getByRole('menuitem', { name: e('copy') }).click()
    await expect.poll(clipboard).toBe(invitation)
    await sharing.evaluate(() => window.store.setConfig({ hideIP: false }))
    await retry.getByLabel(e('loginPassword')).fill(reusable)
    await retry.getByText(e('retry'), { exact: true }).click()
    await expect(hostCount).toHaveAttribute('title', '1', { timeout: 20000 })
    await expect(visiblePassword).toHaveCount(0)
    await expect(invitations).toHaveCount(0)
    await expect(copyPassword).toHaveCount(0)
    await expect(hostSessions.getByRole('listitem')).toContainText('Incoming · 127.0.0.1')
    await sharing.evaluate(() => window.store.setConfig({ hideIP: true }))
    await expect(sharing.locator('.remote-code')).toHaveText('127.0.*.*:' + port)
    await expect(sharing.locator('.remote-address')).toContainText('127.0.*.*')
    await expect(hostSessions.getByRole('listitem')).toContainText('Incoming · 127.0.*.*')
    await sharing.evaluate(() => window.store.setConfig({ hideIP: false }))
    await expect(hostSessions.getByRole('button')).toHaveCount(1)
    // On narrow windows the breadcrumb hides the content but keeps Remote selected.
    await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(740, 740))
    await sharing.locator('.setting-mobile-back-btn:visible').click()
    await expect(hostSessions).toBeHidden()
    await expect(sharing.locator('.remote-sharing')).toHaveCount(0)
    await sharing.locator('.preferences-nav [aria-current=page]').click()
    await expect(hostSessions).toBeVisible()
    await expect(sharing.getByRole('button', { name: 'Stop sharing' })).toBeVisible()
    await hostSessions.getByRole('button', { name: e('disconnect') }).click()
    await expect(hostSessions).toContainText(e('notFoundContent'))
    await expect(hostCount).toHaveCount(0)
    await expect(viewerCount).toHaveAttribute('title', '0')
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(visiblePassword).toHaveValue(reusable)
    await sharing.getByRole('button', { name: e('refresh') + ' · Temporary password' }).click()
    await expect(visiblePassword).not.toHaveValue(reusable)
    await copyPassword.click()
    expect(await clipboard()).toBe(await visiblePassword.inputValue())
    await expect(tempLink).toHaveValue('electerm-remote://:' + await clipboard() + suffix)
    // A lock after Start keeps this LAN listener available, including
    // across a rejected password and a viewer disconnect.
    await host.evaluate(({ powerMonitor }) => {
      powerMonitor.getSystemIdleState = () => 'locked'
      powerMonitor.emit('lock-screen')
    })
    await retry.getByLabel(e('loginPassword')).fill(reusable)
    await retry.getByText(e('retry'), { exact: true }).click()
    await expect(retry).toContainText('Authentication failed', { timeout: 15000 })
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await retry.getByLabel(e('loginPassword')).fill(await visiblePassword.inputValue())
    await retry.getByText(e('retry'), { exact: true }).click()
    await expect(hostCount).toHaveAttribute('title', '1', { timeout: 20000 })
    await expect(activeVideo).toBeVisible()
    await hostSessions.getByRole('button', { name: e('disconnect') }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await sharing.getByRole('button', { name: 'Stop listening' }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Ready (0)')
    expect(await tryBind(port)).toBe(port)
    await host.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleState = () => 'active' })
    await onlyStatic.click()
    await expect(onlyStatic).toBeChecked()
    await sharing.getByText('Start sharing', { exact: true }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(visiblePassword).toHaveCount(0)
    await expect(copyPassword).toHaveCount(0)
    await expect(invitations).toHaveCount(0)
    await expect(sharing.locator('.remote-code')).toHaveText('127.0.0.1:' + port)
    // Viewers can still paste an existing link with an encoded password.
    await quickConnect(page, 'electerm-remote://:' + encodeURIComponent(password) + suffix + '?encodedUserInfo=1')
    await expect(hostCount).toHaveAttribute('title', '1', { timeout: 20000 })
    await sharing.getByText('Stop sharing', { exact: true }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Ready (0)')
    await sharing.getByRole('button', { name: e('del') + ' · Static password' }).click()
    await expect(sharing.getByText(e('savePassword'), { exact: true })).toBeVisible()
    await sharing.getByText('Start sharing', { exact: true }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(visiblePassword).toHaveValue(/^[a-zA-Z0-9_-]{16}$/)
    await expect(visiblePassword).not.toHaveValue(temporary)
    await retry.getByText(e('retry'), { exact: true }).click()
    await expect(retry).toContainText('Authentication failed', { timeout: 15000 })
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await expect(hostCount).toHaveCount(0)
    await expect(invitations).toHaveCount(1)
    await copyTempLink.click()
    const copiedTemporary = await clipboard()
    expect(copiedTemporary).toBe(await tempLink.inputValue())
    await quickConnect(page, copiedTemporary, true)
    await expect(hostCount).toHaveAttribute('title', '1', { timeout: 20000 })
    const history = await page.evaluate(() => window.store.history
      .filter(entry => entry.tab?.type === 'electerm-remote')
      .map(entry => Object.hasOwn(entry.tab, 'password')))
    expect(history.length).toBeGreaterThan(0)
    expect(history).not.toContain(true)
    await hostSessions.getByRole('button', { name: e('disconnect') }).click()
    await expect(remote).toHaveAccessibleName('Electerm Remote · Waiting for connection')
    await startup.click()
    await expect.poll(saved).toEqual(lan)
    await sharing.getByRole('button', { name: 'Stop listening' }).click()
    await sharing.reload()
    await sharing.waitForFunction(() => window.store?.remoteHost.preferences)
    await expect(remote).toHaveAccessibleName('Electerm Remote · Ready (0)')
    expect(await tryBind(port)).toBe(port)
    // Replacing the entire link with a masked preview must ask for a password.
    await page.locator('.sidebar-bar .anticon-thunderbolt').click()
    const input = page.locator('.ant-popover:visible input')
    await input.fill(copiedTemporary)
    const preview = 'electerm-remote://:********' + suffix
    await expect(input).toHaveValue(preview)
    await input.selectText()
    await page.keyboard.insertText(preview)
    await input.press('Enter')
    await expect(page.locator('.remote-wait:visible').getByText(e('connect'), { exact: true })).toBeVisible()
    const movedWindow = viewer.waitForEvent('window')
    expect(await page.evaluate(() => window.store.moveTabToNewWindow(window.store.activeTabId))).toBe(true)
    const moved = await movedWindow
    await expect(moved.locator('.remote-wait').getByText(e('connect'), { exact: true })).toBeVisible()
  } finally {
    await viewer?.close()
    await host.close()
  }
}
