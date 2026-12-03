/**
 * ssh profile login test
 */
const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const log = require('./common/log')
const {
  TEST_PASS,
  TEST_USER
} = require('./common/env')
const uid = require('./common/uid')
const appOptions = require('./common/app-options')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const extendClient = require('./common/client-extend')
const e = require('./common/lang')
const {
  closeApp,
  setupSshConnection
} = require('./common/common')
const { basicTerminalTest } = require('./common/basic-terminal-test')

describe('ssh profile login', function () {
  it('saves an agent-only profile and ignores old bookmark credentials', async function () {
    const electronApp = await electron.launch(isolatedAppOptions(mkdtempSync(join(tmpdir(), 'ssh-review-'))))
    try {
      const client = await electronApp.firstWindow()
      await client.locator('.btns .anticon-setting').click()
      await client.getByRole('tab', { name: e('profiles'), exact: true }).click()
      const form = client.locator('.setting-tabs-profile')
      const name = 'Agent-' + uid()
      const fingerprint = 'SHA256:' + 'A'.repeat(43)
      await form.locator('input#name').fill(name)
      await form.locator('input#username').fill('admin')
      await form.locator('#agentOnly').click()
      await form.locator('#agentIdentity').fill(fingerprint)
      await form.locator('.ant-btn-primary').click()
      await client.waitForFunction(name => window.store.profiles.some(p => p.name === name), name)
      const active = await client.evaluate(name => {
        const profile = window.store.profiles.find(p => p.name === name)
        const tab = { type: 'ssh', authType: 'profiles', profile: profile.id, privateKey: 'stale', password: 'stale' }
        return [
          window.store.applyProfileToTabs(tab),
          ...['rdp', 'vnc'].map(type => window.store.applyProfileToTabs({ type, connectionHoppings: [tab] }).connectionHoppings[0])
        ]
      }, name)
      const expected = { type: 'ssh', username: 'admin', authType: 'agent', agentIdentity: fingerprint }
      expect(active).deep.equal([expected, expected, expected])
    } finally {
      await closeApp(electronApp, __filename)
    }
  })

  it('restores a legacy password and key together through the bookmark editor', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(tmpdir(), 'ssh-review-'))))
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await page.evaluate(() => {
        const bookmark = {
          id: 'legacy-mixed',
          type: 'ssh',
          host: 'example.test',
          title: 'Legacy SSH',
          username: 'user',
          password: 'factor',
          privateKeyPath: '/saved/key',
          authType: 'password'
        }
        window.store.addItem(bookmark, 'bookmarks')
        window.store.mcpEditBookmark({ id: bookmark.id, updates: { title: 'Renamed legacy SSH' } })
        window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === bookmark.id))
      })
      const form = page.locator('#ssh-form')
      const auth = form.getByRole('tabpanel', { name: e('auth'), exact: true })
      await auth.getByText(/This bookmark also has a saved key/).waitFor()
      await auth.getByText(e('password') + ' + ' + e('privateKey'), { exact: true }).click()
      expect(await auth.locator('input[id$="_privateKeyPath"]').inputValue()).equal('/saved/key')
      expect(await auth.locator('input[id$="_password"]').inputValue()).equal('factor')
      await form.getByRole('button', { name: e('save'), exact: true }).click()
      await page.waitForFunction(() => window.store.bookmarks.find(b => b.id === 'legacy-mixed')?.authType === 'passwordAndKey')
      const active = await page.evaluate(() => window.store.applyProfile(window.store.bookmarks.find(b => b.id === 'legacy-mixed')))
      expect([active.privateKeyPath, active.password]).deep.equal(['/saved/key', 'factor'])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('infers SSH key authentication after applying CLI JSON options', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(tmpdir(), 'ssh-review-'))))
    try {
      const client = await app.firstWindow()
      await client.waitForFunction(() => window.store?.addTabFromCommandLine)
      const results = await client.evaluate(async () => {
        const store = window.store
        const open = store.ipcOpenTab
        const tabs = []
        try {
          store.ipcOpenTab = tab => tabs.push(store.applyProfile(tab))
          for (const target of ['admin@example.test', 'admin@bastion', 'ssh://admin@example.test']) {
            store.addTabFromCommandLine(null, { argv: [target], options: { opts: JSON.stringify({ privateKeyPath: '/key' }) } })
          }
          store.addTabFromCommandLine(null, {
            argv: ['admin@example.test'],
            options: { opts: JSON.stringify({ authType: 'password', privateKeyPath: '/unused', password: 'saved' }) }
          })
          store.addTabFromCommandLine(null, {
            argv: ['ssh://admin@example.test'],
            options: { privateKeyPath: '/encrypted', passphrase: 'provided' }
          })
          const pin = { authType: 'agent', agentIdentity: 'SHA256:test' }
          store.addTabFromCommandLine(null, {
            argv: ['ssh://admin@example.test?opts=' + JSON.stringify(pin)],
            options: { privateKeyPath: '/unused' }
          })
          store.addTabFromCommandLine(null, {
            argv: ['example.test'],
            options: { user: 'admin', privateKeyPath: '/mixed', password: 'factor' }
          })
          const previous = { privateKey: 'old-inline', privateKeyPath: '/old', identityFiles: ['/old'], certificate: 'old-certificate', certificatePath: '/old-cert.pub' }
          store.addTabFromCommandLine(null, {
            argv: ['admin@example.test'],
            options: { privateKeyPath: '/replacement', opts: JSON.stringify(previous) }
          })
          for (const host of ['ssh://admin@example.test', 'admin@bastion']) {
            for (const patch of [{ privateKeyPath: '/override' }, { identityFiles: ['/only.pub'] }]) {
              store.addTabFromCommandLine(null, {
                argv: [host + '?opts=' + JSON.stringify(previous)], options: { opts: JSON.stringify(patch) }
              })
            }
          }
        } finally {
          store.ipcOpenTab = open
        }
        const replacements = tabs.splice(-5)
        return [...tabs.map(tab => [tab.host, tab.authType || '', tab.privateKeyPath || '', tab.passphrase || tab.password || '']),
          ...replacements.map(t => [t.privateKeyPath || '', t.privateKey || '', t.identityFiles, t.identitiesOnly, t.certificate || '', t.certificatePath || ''])]
      })
      expect(results).deep.equal([
        ['example.test', 'privateKey', '/key', ''], ['bastion', 'privateKey', '/key', ''],
        ['example.test', 'privateKey', '/key', ''], ['example.test', 'password', '', 'saved'],
        ['example.test', 'privateKey', '/encrypted', 'provided'], ['example.test', 'agent', '', ''], ['example.test', 'passwordAndKey', '/mixed', 'factor'],
        ['/replacement', '', ['/replacement'], true, '', ''],
        ...Array(2).fill([['/override', '', ['/override'], undefined, '', ''], ['', '', ['/only.pub'], undefined, '', '']]).flat()
      ])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('reconciles destination and jump keys edited in the OpenSSH import preview', async function () {
    const options = isolatedAppOptions(mkdtempSync(join(tmpdir(), 'ssh-preview-')))
    const ssh = join(options.env.HOME, '.ssh')
    mkdirSync(ssh, { recursive: true })
    writeFileSync(join(ssh, 'config'), [
      'Host preview-target', '  ProxyJump preview-relay', '  IdentityFile /old-target',
      'Host preview-relay', '  IdentityFile /old-relay', 'Host *', '  IdentitiesOnly yes'
    ].join('\n'))
    const app = await electron.launch(options)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.initLoadingData === false)
      await page.evaluate(async () => {
        await window.store.fetchSshConfigItems()
        window.store.showSshConfigModal = true
      })
      const dialog = page.locator('.custom-modal-content').filter({ hasText: e('loadSshConfigs') })
      const item = dialog.locator('.ssh-config-item').filter({ hasText: '"title": "preview-target"' })
      await item.locator('.ssh-config-item-edit-icon').click()
      const input = dialog.locator('textarea')
      const edited = JSON.parse(await input.inputValue())
      edited.privateKeyPath = '/new-target'
      edited.connectionHoppings[0].privateKeyPath = '/new-relay'
      await input.fill(JSON.stringify(edited))
      await dialog.locator('.icon-success').click()
      await dialog.getByRole('button', { name: e('import'), exact: true }).click()
      await page.waitForFunction(() => window.store.bookmarks.some(b => b.title === 'preview-target'))
      const files = await page.evaluate(() => {
        const target = window.store.bookmarks.find(b => b.title === 'preview-target')
        return [target, ...target.connectionHoppings].map(b => b.identityFiles)
      })
      expect(files).deep.equal([['/new-target'], ['/new-relay']])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('redacts imported identity paths and clears them on an MCP auth mode change', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(tmpdir(), 'ssh-review-'))))
    try {
      const client = await app.firstWindow()
      await client.waitForFunction(() => window.store?.initLoadingData === false)
      const result = await client.evaluate(async () => {
        const store = window.store
        const { id } = await store.mcpAddBookmark({
          type: 'ssh',
          host: 'localhost',
          privateKeyPath: '/original',
          identityFiles: ['/original']
        })
        const visible = store.mcpGetBookmark({ id })
        const listed = store.mcpListBookmarks().find(b => b.id === id)
        store.mcpEditBookmark({ id, updates: { identityFiles: ['/new.pub'] } })
        const editedPath = store.bookmarks.find(b => b.id === id).privateKeyPath
        store.mcpEditBookmark({ id, updates: { authType: 'password' } })
        const edited = store.bookmarks.find(b => b.id === id)
        return [visible.authType, Boolean(visible.identityFiles), Boolean(listed.identityFiles), edited.authType, Boolean(edited.identityFiles), Boolean(editedPath)]
      })
      expect(result).deep.equal(['privateKey', false, false, 'password', false, false])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('should create profile and login using it', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(3500)

    // First create an SSH connection to get proper tab data
    await setupSshConnection(client, {
      waitAfterConnect: 5500
    })
    log('0104.profile-use.spec.js: ssh form submitted')
    log('0104.profile-use.spec.js: ssh connected')

    // Get the SSH tab data
    const sshTab = await client.evaluate(() => {
      return window.store.tabs[window.store.tabs.length - 1]
    })
    log('0104.profile-use.spec.js: ssh tab data retrieved')

    // Create profile
    await client.click('.btns .anticon-setting')
    log('0104.profile-use.spec.js: setting opened')
    await delay(2500)
    await client.click(`.setting-tabs [role="tab"]:has-text("${e('profiles')}")`)
    log('0104.profile-use.spec.js: profiles tab clicked')
    await delay(500)

    const profileName = 'Test-Profile-' + uid()
    await client.setValue('.setting-tabs-profile input#name', profileName)
    log('0104.profile-use.spec.js: profile name set')
    await client.setValue('.setting-tabs-profile input#password', TEST_PASS)
    await client.setValue('.setting-tabs-profile input#username', TEST_USER)
    await delay(150)

    const profileCountPrev = await client.evaluate(() => {
      return window.store.profiles.length
    })
    await client.click('.setting-tabs-profile .ant-btn-primary')
    log('0104.profile-use.spec.js: profile save clicked')
    await delay(2550)

    // Verify profile was created
    const profileCount = await client.evaluate(() => {
      return window.store.profiles.length
    })
    expect(profileCount).equal(profileCountPrev + 1)
    log('0104.profile-use.spec.js: profile created')

    // Get profile ID and create tab with it
    await client.evaluate((data) => {
      window.store.showModal = 0
    })
    await client.evaluate((data) => {
      const profile = window.store.profiles.find(p => p.name === data.name)
      const nt = {
        ...data.tab,
        id: 'sdfdsf',
        pid: '',
        profile: profile.id
      }
      nt.authType = 'profiles'
      delete nt.password
      window.store.addTab(nt)
    }, {
      name: profileName,
      tab: sshTab
    })
    log('0104.profile-use.spec.js: tab with profile added')
    await delay(5500)

    // Verify connection works
    await basicTerminalTest(client, 'ls')
    log('0104.profile-use.spec.js: basic terminal test done')

    await closeApp(electronApp, __filename)
    log('0104.profile-use.spec.js: app closed')
  })
})
