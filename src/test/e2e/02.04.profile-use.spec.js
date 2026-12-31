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
const { currentTestRoot } = require('./common/launch-options')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const extendClient = require('./common/client-extend')
const e = require('./common/lang')
const {
  closeApp,
  setupSshConnection
} = require('./common/common')
const { basicTerminalTest } = require('./common/basic-terminal-test')

describe('ssh profile login', function () {
  it('uses the selected profile password and agent identity for bookmarks and jumps', async function () {
    const electronApp = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-review-'))))
    try {
      const client = await electronApp.firstWindow()
      await client.locator('.btns .anticon-setting').click()
      await client.getByRole('tab', { name: e('profiles'), exact: true }).click()
      const form = client.locator('.setting-tabs-profile')
      const name = 'Agent-' + uid()
      const fingerprint = 'SHA256:' + 'A'.repeat(43)
      await form.locator('input#name').fill(name)
      await form.locator('input#username').fill('admin')
      await form.locator('input#password').fill('profile-password')
      await form.locator('#agentIdentity').fill(fingerprint)
      await form.locator('.ant-btn-primary').click()
      await client.waitForFunction(name => window.store.profiles.some(p => p.name === name), name)
      const active = await client.evaluate(name => {
        const profile = window.store.profiles.find(p => p.name === name)
        const tab = { type: 'ssh', authType: 'profiles', profile: profile.id, privateKey: 'stale', password: 'stale' }
        return [
          window.store.applyProfileToTabs(tab),
          ...['rdp', 'vnc'].map(type => window.store.applyProfileToTabs({ type, connectionHoppings: [tab] }).connectionHoppings[0])
        ].map(t => [t.username, t.password, t.privateKey || '', t.agentIdentity])
      }, name)
      const expected = ['admin', 'profile-password', '', fingerprint]
      expect(active).deep.equal([expected, expected, expected])
    } finally {
      await closeApp(electronApp, __filename)
    }
  })

  it('keeps a replaced profile key and clears its old certificate across two submits', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-profile-rotation-'))))
    try {
      const page = await app.firstWindow()
      await page.locator('.btns .anticon-setting').click()
      await page.getByRole('tab', { name: e('profiles'), exact: true }).click()
      await page.evaluate(() => {
        window.store.addItem({
          id: 'rotate-profile', name: 'Rotate profile', password: 'saved', privateKeyPath: '/A', certificatePath: '/A-cert.pub'
        }, 'profiles')
        window.store.setSettingItem(window.store.profiles.find(p => p.id === 'rotate-profile'))
      })
      const form = page.locator('.setting-tabs-profile')
      await form.locator('input#privateKeyPath').fill('/B')
      const submit = form.getByRole('button', { name: e('submit'), exact: true })
      await submit.click()
      await page.waitForFunction(() => window.store.profiles.find(p => p.id === 'rotate-profile').privateKeyPath === '/B')
      await form.locator('input#username').fill('second-save')
      await submit.click()
      await page.waitForFunction(() => window.store.profiles.find(p => p.id === 'rotate-profile').username === 'second-save')
      const fields = await page.evaluate(() => {
        const p = window.store.profiles.find(p => p.id === 'rotate-profile')
        return [p.privateKeyPath, p.certificatePath, p.password]
      })
      expect(fields).deep.equal(['/B', '', 'saved'])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('keeps edits from both SSH tabs until the user clears a credential', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-review-'))))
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
          authType: 'password',
          hasHopping: true,
          connectionHoppings: [
            { id: 'own', host: 'own.example', username: 'user', port: 22, password: 'own', profile: 'chosen', authType: 'password' },
            { id: 'profile', host: 'profile.example', username: 'ignored', port: 22, password: 'unused', profile: 'chosen', authType: 'profiles' }
          ]
        }
        window.store.addItem({ id: 'chosen', name: 'Hop profile', username: 'admin', privateKeyPath: '/profile/key' }, 'profiles')
        window.store.addItem(bookmark, 'bookmarks')
        window.store.mcpEditBookmark({ id: bookmark.id, updates: { title: 'Renamed legacy SSH' } })
        window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === bookmark.id))
      })
      const form = page.locator('#ssh-form')
      const auth = form.getByRole('tabpanel', { name: e('auth'), exact: true })
      const passwordTab = auth.locator('.ant-radio-group').getByText(e('password'), { exact: true })
      const keyTab = auth.getByText(e('privateKey') + '/' + e('certificate'), { exact: true })
      const keyPath = auth.locator('input[id$="_privateKeyPath"]')
      const password = auth.locator('input[id$="_password"]')
      const buttons = auth.locator('.ant-radio-group').first()
      expect(await password.inputValue()).equal('factor')
      expect(await buttons.getByRole('radio').count()).equal(3)
      const hops = form.locator('.connection-hopping-table tbody')
      await expect(hops).toHaveCount(0)
      await form.getByRole('tab', { name: e('connectionHopping'), exact: true }).click()
      await expect(hops.getByText('user:*****@own.example:22', { exact: true })).toHaveCount(1)
      await expect(hops.getByText('[profile] admin@profile.example:22(privateKey:*****)', { exact: true })).toHaveCount(1)
      await form.getByRole('tab', { name: e('auth'), exact: true }).click()
      await password.fill('updated password')
      await keyTab.click()
      expect(await keyPath.inputValue()).equal('/saved/key')
      await keyPath.fill('/new/key')
      await passwordTab.click()
      expect(await password.inputValue()).equal('updated password')
      const copyMenu = page.locator('.form-title:visible .anticon-share-alt')
      await copyMenu.click()
      const json = page.getByRole('menuitem').filter({ hasText: 'JSON' }).locator('span[title]').first()
      const preview = JSON.parse(await json.getAttribute('title'))
      expect(preview.password).equal('••••')
      await json.click()
      const copied = JSON.parse(await page.evaluate(() => window.pre.readClipboard()))
      expect([copied.password, copied.privateKeyPath, copied.identityFiles]).deep.equal(['updated password', '/new/key', undefined])
      const save = form.locator('.bf-actions').getByText(e('save'), { exact: true })
      await save.click()
      await page.waitForFunction(() => {
        const b = window.store.bookmarks.find(b => b.id === 'legacy-mixed')
        return b?.privateKeyPath === '/new/key' && b.password === 'updated password'
      })
      await keyTab.click()
      await keyPath.fill('')
      await passwordTab.click()
      await save.click()
      await page.waitForFunction(() => window.store.bookmarks.find(b => b.id === 'legacy-mixed')?.privateKeyPath === '')
      const active = await page.evaluate(() => window.store.applyProfile(window.store.bookmarks.find(b => b.id === 'legacy-mixed')))
      expect([active.privateKeyPath, active.password, active.identityFiles]).deep.equal(['', 'updated password', undefined])
      await password.fill('')
      await keyTab.click()
      await copyMenu.click()
      expect(JSON.parse(await json.getAttribute('title')).password || '').equal('')
      const quick = page.getByRole('menuitem').filter({ hasText: e('quickConnect') }).locator('span[title]').first()
      expect((await quick.getAttribute('title')).includes('updated password')).equal(false)
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('keeps a retired imported identity and certificate out of subsequent copies and saves', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-rotation-'))))
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.configLoaded)
      await page.evaluate(() => {
        const bookmark = {
          id: 'rotate-twice',
          type: 'ssh',
          host: 'example.test',
          authType: 'privateKey',
          privateKey: 'old inline',
          privateKeyPath: '/A',
          certificate: 'old certificate',
          certificatePath: '/A-cert.pub',
          identityFiles: ['/A'],
          identitiesOnly: false
        }
        window.store.addItem(bookmark, 'bookmarks')
        window.store.openBookmarkEdit(window.store.bookmarks.find(b => b.id === bookmark.id))
      })
      const form = page.locator('#ssh-form')
      const auth = form.getByRole('tabpanel', { name: e('auth'), exact: true })
      await auth.locator('input[id$="_privateKeyPath"]').fill('/B')
      const save = form.locator('.bf-actions').getByText(e('save'), { exact: true })
      await save.click()
      await page.waitForFunction(() => window.store.bookmarks.find(b => b.id === 'rotate-twice').privateKeyPath === '/B')
      const copyMenu = page.locator('.form-title:visible .anticon-share-alt')
      await copyMenu.click()
      const json = page.getByRole('menuitem').filter({ hasText: 'JSON' }).locator('span[title]').first()
      const preview = JSON.parse(await json.getAttribute('title'))
      await copyMenu.click()
      await auth.locator('input[id$="_username"]').fill('second-save')
      await save.click()
      await page.waitForFunction(() => window.store.bookmarks.find(b => b.id === 'rotate-twice').username === 'second-save')
      const saved = await page.evaluate(() => JSON.parse(JSON.stringify(window.store.bookmarks.find(b => b.id === 'rotate-twice'))))
      for (const b of [preview, saved]) {
        expect([b.privateKeyPath, b.identityFiles, b.identitiesOnly, b.privateKey, b.certificate, b.certificatePath]).deep.equal(['/B', ['/B'], true, '', '', ''])
      }
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('infers SSH key authentication after applying CLI JSON options', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-review-'))))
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
          const pin = { agentIdentity: 'SHA256:test' }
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
        ['example.test', 'privateKey', '/key', ''], ['example.test', 'password', '/unused', 'saved'],
        ['example.test', 'privateKey', '/encrypted', 'provided'], ['example.test', 'privateKey', '/unused', ''], ['example.test', 'password', '/mixed', 'factor'],
        ['/replacement', '', ['/replacement'], true, '', ''],
        ...Array(2).fill([['/override', '', ['/override'], undefined, '', ''], ['', '', ['/only.pub'], undefined, '', '']]).flat()
      ])
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('keeps Import disabled when reopening an SSH preview during reload', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.store?.initLoadingData === false)
      await page.evaluate(async () => {
        const { store } = window
        await store.fetchSshConfigItems()
        window.localStorage.setItem('ssh-config-loaded', 'yes')
        store.sshConfigs = [{ title: 'old-host' }]
        store.fetchSshConfigItems = () => new Promise(resolve => {
          window.finishReload = () => {
            store.sshConfigs = [{ title: 'new-host' }]
            resolve(store.sshConfigs)
          }
        })
        store.showSshConfigModal = true
      })
      const modal = page.locator('.custom-modal-content')
      const submit = modal.getByRole('button', { name: e('import'), exact: true })
      await modal.getByRole('button', { name: e('reload') }).click()
      await expect(submit).toBeDisabled()
      await modal.locator('.custom-modal-close').click()
      await expect(modal).toHaveCount(0)
      await page.evaluate(() => { window.store.showSshConfigModal = true })
      await expect(submit).toBeDisabled()
      await page.evaluate(() => window.finishReload())
      await expect(submit).toBeEnabled()
      await expect(modal.locator('.ssh-config-item')).toContainText('new-host')
    } finally {
      await app.close()
    }
  })

  it('reconciles destination and jump keys edited in the OpenSSH import preview', async function () {
    const options = isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-preview-')))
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
      // Preview edits must not override the new bookmark's storage key.
      edited.id = 'preview-id'
      edited._id = { bad: 1 }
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
      await page.waitForFunction(() => {
        const target = window.store.bookmarks.find(b => b.title === 'preview-target')
        return window.store.bookmarksMap.has(target.id)
      })
      const saved = await page.evaluate(async () => {
        const { id } = window.store.bookmarks.find(b => b.title === 'preview-target')
        const row = await window.pre.runGlobalAsync('dbAction', 'bookmarks', 'findOne', { _id: id })
        return { id, title: row?.title }
      })
      expect(saved.title).equal('preview-target')
      expect(saved.id).not.toEqual('preview-id')
    } finally {
      await closeApp(app, __filename)
    }
  })

  it('redacts imported identity paths and keeps them when MCP changes the editor tab', async function () {
    const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-review-'))))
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
        return [visible.authType, Boolean(visible.identityFiles), Boolean(listed.identityFiles), edited.authType, [...edited.identityFiles], Boolean(editedPath)]
      })
      expect(result).deep.equal(['privateKey', false, false, 'password', ['/new.pub'], false])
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
