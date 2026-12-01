const { test, expect, _electron: electron } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const { once } = require('node:events')
const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { attachSftp } = require('../integration/lib/ssh-test-server')

test('remote history respects the authenticated user, pane selection and late link resolution', async () => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'sftp-accounts-'))
  const options = isolatedAppOptions(root)
  const remote = join(root, 'remote')
  mkdirSync(join(remote, 'many'), { recursive: true })
  symlinkSync(remote, join(remote, 'many', 'zz-link'), 'dir')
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
    rmSync(root, { recursive: true, force: true })
  }
})
