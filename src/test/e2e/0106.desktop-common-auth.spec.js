const { _electron: electron, test, expect } = require('@playwright/test')
const { once } = require('node:events')
const WebSocket = require('ws')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')

test('a protected desktop requires a new login when its document reloads on the same backend', async () => {
  test.setTimeout(90000)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-common-auth-'))
  const home = path.join(dir, 'home')
  const options = isolatedAppOptions(dir)
  const launch = () => electron.launch(options)
  let app
  let native
  let files
  try {
    app = await launch()
    let page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    const remote = { host: '127.0.0.1', port: 7444, autoStart: false }
    await page.evaluate(settings => window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, settings), remote)
    expect(await page.evaluate(() => window.pre.runGlobalAsync('setPassword', 'fixture-password'))).toBe(true)
    await page.reload()
    await expect(page.locator('.login-wrap input')).toBeVisible()
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    const password = page.locator('.login-wrap input')
    async function expectLocked () {
      await expect(password).toBeVisible()
      await page.waitForFunction(() => window.et?.globs?.config?.tokenElecterm)
      const result = await page.evaluate(() => {
        const { requireAuth, tokenElecterm, port } = window.et.globs.config
        return { requireAuth, tokenElecterm, port }
      })
      const ipcError = await page.evaluate(async token => {
        try {
          await window.et.openCommonChannel(token)
        } catch (err) {
          return err.message
        }
      }, result.tokenElecterm)
      expect(ipcError).toBe('auth required')
      await expect(page.evaluate(() => window.pre.runGlobalAsync('listWidgetInstances'))).rejects.toThrow(/auth required/)
      await expect(page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'addresses'))).rejects.toThrow(/auth required/)
      await expect(page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'preferences'))).rejects.toThrow(/auth required/)
      await expect(page.evaluate(() => window.pre.runGlobalAsync('remoteDesktop', 'hostState'))).rejects.toThrow(/auth required/)
      expect(result.requireAuth).toBe(true)
      const probe = new WebSocket(`ws://127.0.0.1:${result.port}/common/s?token=${result.tokenElecterm}`)
      const [code, reason] = await once(probe, 'close')
      expect(code).toBe(1008)
      expect(reason.toString()).toBe('auth required')
      return result
    }
    async function login ({ delayTab = false } = {}) {
      if (delayTab) {
        await page.evaluate(() => {
          const invoke = window.pre.runGlobalAsync
          window.pre.runGlobalAsync = async (name, ...args) => {
            if (name === 'getInitialTab') {
              window.pre.runGlobalAsync = invoke
              await new Promise(resolve => { window.resumeStartup = resolve })
            }
            return invoke(name, ...args)
          }
        })
      }
      await password.fill('fixture-password')
      await password.press('Enter')
      if (delayTab) {
        await page.waitForFunction(() => !!window.resumeStartup)
        await expect(password).toHaveCount(0)
        await expect(page.locator('.login-wrap .app-drag')).toBeVisible()
        await expect(page.locator('.login-wrap .ant-spin-spinning')).toBeVisible()
        await page.evaluate(() => window.resumeStartup())
      }
      await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
      await expect(page.locator('.login-wrap')).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => window.store.remoteHost.preferences)).toEqual({
        ...remote, network: 'lan', customServer: ''
      })
      const stat = await page.evaluate(dir => window.wsFetch({ action: 'fs', func: 'statCustom', args: [dir] }), home)
      expect(stat.isD).toBe(true)
      expect(await page.evaluate(() => window.pre.runGlobalAsync('listWidgetInstances'))).toBeInstanceOf(Array)
    }
    const backendPid = () => app.evaluate(({ app }) =>
      process.mainModule.require(app.getAppPath() + '/lib/glob-state').get('childPid'))
    const original = await expectLocked()
    const pid = await backendPid()
    expect(pid).toBeGreaterThan(0)
    await login({ delayTab: true })
    // Hold a native common socket outside the renderer so its shutdown proves
    // the backend revoked the previous document, even for the WebSocket route.
    const url = 'ws://127.0.0.1:' + original.port + '/common/s?token=' + original.tokenElecterm
    native = new WebSocket(url)
    await once(native, 'open')
    const response = once(native, 'message')
    native.send(JSON.stringify({ action: 'fs', func: 'statCustom', args: [home], id: 'stat' }))
    expect(JSON.parse((await response)[0]).data.isD).toBe(true)
    const created = once(native, 'message')
    native.send(JSON.stringify({ action: 'create-terminal', id: 'create', body: { type: 'ftp', uid: 'native-files' } }))
    const { port } = JSON.parse((await created)[0]).data
    files = new WebSocket(`ws://127.0.0.1:${port}/sftp/files?token=${original.tokenElecterm}`)
    await once(files, 'open')
    // FTP readlink returns the path locally. This confirms the worker
    // authorized the socket without needing a separate upstream FTP server.
    const fileReply = once(files, 'message')
    files.send(JSON.stringify({ action: 'sftp-new', type: 'ftp', id: 'files', terminalId: 'native-files' }))
    files.send(JSON.stringify({ action: 'sftp-func', id: 'files', uid: 'read', func: 'readlink', args: ['/sample'] }))
    expect(JSON.parse((await fileReply)[0])).toEqual({ id: 'read', data: '/sample' })
    const closed = Promise.all([once(native, 'close'), once(files, 'close')])
    await page.reload()
    await closed
    const probe = net.connect(port, '127.0.0.1')
    try {
      await expect(once(probe, 'connect')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
    } finally {
      probe.destroy()
    }
    const replacement = await expectLocked()
    expect(replacement.tokenElecterm).not.toBe(original.tokenElecterm)
    expect(await backendPid()).toBe(pid)
    native = new WebSocket(url)
    expect((await once(native, 'close'))[0]).toBe(1008)
    expect(await page.evaluate(() => window.pre.runGlobalAsync('checkPassword', 'wrong-password'))).toBe(false)
    await login()
    expect(await page.evaluate(() => window.pre.runGlobalAsync('setPassword', ''))).toBe(true)
    await page.reload()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await expect(password).toHaveCount(0)
    expect(await backendPid()).toBe(pid)
  } finally {
    native?.terminate()
    files?.terminate()
    await app?.close()
    // Windows may keep a profile handle open briefly after Electron exits.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
