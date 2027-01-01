const { _electron: electron, test, expect } = require('@playwright/test')
const { Server, utils } = require('@electerm/ssh2')
const FtpSrv = require('@electerm/ftp-srv')
const { randomInt } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const appOptions = require('./common/app-options')
const { attachSftp } = require('../integration/lib/ssh-test-server')

// Proxy one attachment so the test can interrupt the port independently of
// an explicit close from the terminal or transfer UI.
function interposeSessionPort ({ BrowserWindow, MessageChannelMain }, stage) {
  const target = stage?.windowId ? BrowserWindow.fromId(stage.windowId) : BrowserWindow.getAllWindows()[0]
  const dropAt = stage?.dropAt || stage
  const frame = target.webContents.mainFrame
  const postMessage = frame.postMessage
  frame.postMessage = function (name, message, ports) {
    if (name !== 'session-port') return postMessage.call(this, name, message, ports)
    frame.postMessage = postMessage
    const [worker] = ports
    const { port1, port2 } = new MessageChannelMain()
    global.dropTestAttachment = () => {
      worker.close()
      port1.close()
    }
    worker.on('message', e => port1.postMessage(e.data))
    port1.on('message', e => {
      if (dropAt === 'open' && e.data.type === 'open') return global.dropTestAttachment()
      worker.postMessage(e.data)
      if (dropAt === 'transfer-new' && e.data.type === 'data' && JSON.parse(e.data.data).action === 'transfer-new') {
        global.dropTestAttachment()
      }
    })
    worker.start()
    port1.start()
    postMessage.call(this, name, message, [port2])
  }
}

const editWarning = page => page.locator('.message-item.warning').filter({ hasText: 'Finish editing files before moving this tab.' })

async function checkEditorBlocksMove (page, id, name, text) {
  // Even a refresh of the other pane must leave an inline draft protected
  // when an existing window asks for the tab.
  const input = page.locator('.session-current .file-list.remote .sftp-item input')
  for (const action of ['doRename', 'newItem']) {
    await page.evaluate(({ id, name, action }) => {
      const pane = window.refs.get('sftp-' + id)
      const file = pane.state.remote.find(file => file.name === name)
      window.filesRef.get('file-' + file.id)[action](false)
    }, { id, name, action })
    await expect(input).toBeVisible()
    await page.evaluate(id => window.refs.get('sftp-' + id).localList(), id)
    if (action === 'doRename') {
      // Cancel a local draft while the remote rename is still saving.
      await page.evaluate(id => {
        const pane = window.refs.get('sftp-' + id)
        const rename = pane.sftp.rename
        pane.sftp.rename = () => new Promise(resolve => {
          pane.sftp.rename = rename
          window.finishRename = resolve
        })
      }, id)
      await input.fill('renamed.txt')
      await input.blur()
      await page.evaluate(id => window.refs.get('sftp-' + id).localDom.newItem(false), id)
      const local = page.locator('.session-current .file-list.local .sftp-item input')
      await local.focus()
      await local.blur()
      await expect(local).toHaveCount(0)
    } else {
      // A failed create keeps its editable name. A second inline action
      // on this side must not replace it or clear the guard.
      await page.evaluate(id => {
        const client = window.refs.get('sftp-' + id).sftp
        const touch = client.touch
        client.touch = async () => {
          client.touch = touch
          throw new Error('Cannot create file')
        }
      }, id)
      await input.fill('draft.txt')
      await input.blur()
      await page.evaluate(({ id, name }) => {
        const file = window.refs.get('sftp-' + id).state.remote.find(f => f.name === name)
        window.filesRef.get('file-' + file.id).doRename()
      }, { id, name })
      await expect(input).toHaveValue('draft.txt')
    }
    expect(await page.evaluate(id => window.store.moveTabToWindow(id, 'expired-ticket'), id)).toBe(false)
    await expect(editWarning(page)).toBeVisible()
    if (action === 'doRename') await page.evaluate(() => window.finishRename())
    else {
      await input.fill('')
      await input.blur()
    }
    await expect(input).toHaveCount(0)
    await editWarning(page).locator('.message-close').click()
  }

  // Stub only the external program. Keep the managed copy and its watcher
  // in the original window without asking to move it.
  const copy = await page.evaluate(async ({ id, name }) => {
    const run = window.pre.runGlobalAsync
    let local
    window.pre.runGlobalAsync = async (action, ...args) => {
      if (action === 'openFileWithEditor') local = args[0]
      else return run(action, ...args)
    }
    try {
      const pane = window.refs.get('sftp-' + id)
      await pane.remoteEditors.open(pane.state.remote.find(file => file.name === name), 'test-editor')
      return local
    } finally {
      window.pre.runGlobalAsync = run
    }
  }, { id, name })
  const move = page.evaluate(id => window.store.moveTabToNewWindow(id), id)
  await expect(page.getByText(/reload the remote pane before moving this tab/)).toBeVisible()
  await expect(page.locator('dialog.custom-modal-wrap')).toHaveCount(0)
  expect(await move).toBe(false)
  expect(fs.readFileSync(copy, 'utf8')).toBe(text)

  // Reordering within the same window still works while syncing.
  const tabs = page.locator('.v1 .tabs-inner .tab')
  await page.locator(`.v1 .tab[data-id="${id}"]`).dragTo(tabs.first(), { targetPosition: { x: 5, y: 15 } })
  await expect(tabs.first()).toHaveAttribute('data-id', id)
  expect(await page.evaluate(id => window.refs.get('sftp-' + id).remoteEditors.hasEdits(), id)).toBe(true)
  await page.locator('.session-current .sftp-remote-section .sftp-panel-title .anticon-reload').click()
  await expect.poll(() => fs.existsSync(copy)).toBe(false)
  await expect(page.locator(`.session-current .file-list.remote [title="${name}"]`).first()).toBeVisible()
}

test('desktop control, shells, SFTP and downloads work with network WebSockets blocked', async () => {
  test.setTimeout(90000)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-ssh-port-'))
  const remote = path.join(root, 'remote')
  fs.mkdirSync(remote)
  const contents = Buffer.from([0, 255, 19, 127, 128])
  fs.writeFileSync(path.join(remote, 'sample.bin'), contents)
  const clients = new Set()
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    let username
    clients.add(client)
    client.on('error', () => {})
    client.on('close', () => clients.delete(client))
    client.on('authentication', ctx => {
      username = ctx.username
      ctx.accept()
    })
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept?.())
      session.on('sftp', accept => attachSftp(accept(), remote))
      session.on('shell', accept => {
        const channel = accept()
        channel.write(`ready-${username}\r\n`)
        channel.on('data', bytes => channel.write(bytes))
      })
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    const open = (username, fileOnly = false) => page.evaluate(({ username, port, fileOnly }) => {
      window.store.addTab({
        type: 'ssh', host: '127.0.0.1', username, port, password: 'test', startDirectory: '/', enableSftp: true, enableSsh: !fileOnly
      })
      return window.store.activeTabId
    }, { username, fileOnly, port: server.address().port })
    const screen = id => page.evaluate(id => {
      const buffer = window.refs.get('term-' + id)?.term?.buffer.active
      if (!buffer) return ''
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true)).join('\n')
    }, id)
    // Exercise startup as well as new sessions with real network WebSockets
    // disabled in Chromium, including requests made by the web worker.
    await page.waitForFunction(() => window.store?.configLoaded)
    await app.evaluate(({ BrowserWindow }) => {
      global.sessionWebSockets = []
      const { session } = BrowserWindow.getAllWindows()[0].webContents
      session.webRequest.onBeforeRequest((details, respond) => {
        const block = details.resourceType === 'webSocket'
        if (block) global.sessionWebSockets.push(new URL(details.url).pathname)
        respond({ cancel: block })
      })
    })
    await page.reload()
    await page.waitForFunction(() => window.refs?.get('term-' + window.store?.activeTabId)?.socket?.readyState === WebSocket.OPEN)
    await app.evaluate(interposeSessionPort)
    const first = await open('first')
    await page.getByRole('button', { name: 'Trust and Save' }).click({ timeout: 15000 })
    await expect.poll(() => screen(first), { timeout: 15000 }).toContain('ready-first')
    const second = await open('second')
    await expect.poll(() => screen(second)).toContain('ready-second')
    // Exercise the application's wake handler while the SSH shells are live.
    await page.evaluate(() => window.et.commonWs.close())
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await page.waitForFunction(() => window.et.wsOpened)
    expect(await page.evaluate(id =>
      window.wsFetch({ action: 'resize-terminal', pid: id, cols: 99, rows: 33 }), first)).toBe('ok')

    await page.evaluate(id => {
      window.attachmentRestored = new Promise(resolve => {
        window.refs.get('term-' + id).socket.addEventListener('reattached', () => resolve(), { once: true })
      })
    }, first)
    await app.evaluate(() => global.dropTestAttachment())
    await page.evaluate(() => window.attachmentRestored)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('first-only-雪\r\n'), first)
    await expect.poll(() => screen(first)).toContain('first-only-雪')
    expect(await screen(second)).not.toContain('first-only-雪')
    await page.evaluate(id => window.store.delTab(id), first)
    await expect.poll(() => clients.size).toBe(1)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('still-running\r\n'), second)
    await expect.poll(() => screen(second)).toContain('still-running')

    await page.locator(`.tab[data-id="${second}"] div.tab-title`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'New Tab on Same Connection' }).click()
    const shared = await page.evaluate(() => window.store.activeTabId)
    expect(shared).not.toBe(second)
    await expect.poll(() => screen(shared)).toContain('ready-second')
    expect(clients.size).toBe(1)
    await page.evaluate(id => window.store.delTab(id), second)
    await page.evaluate(id => window.refs.get('term-' + id).socket.send('shared-still-running\r\n'), shared)
    await expect.poll(() => screen(shared)).toContain('shared-still-running')

    await page.evaluate(id => window.store.duplicateTab(id), shared)
    const duplicate = await page.evaluate(() => window.store.activeTabId)
    await expect.poll(() => screen(duplicate)).toContain('ready-second')
    expect(clients.size).toBe(2)
    await page.evaluate(id => window.store.delTab(id), duplicate)
    await expect.poll(() => clients.size).toBe(1)

    // The SFTP pane of a running SSH tab has the same editor guard.
    fs.writeFileSync(path.join(remote, 'draft.txt'), 'draft')
    await page.locator(`.tab[data-id="${shared}"]`).click()
    await page.evaluate(id => window.store.updateTab(id, { pane: 'fileManager' }), shared)
    await page.locator('.session-current .file-list.remote .real-file-item[title="draft.txt"]').dblclick({ timeout: 10000 })
    await expect(page.locator('.file-edit-form textarea')).toHaveValue('draft')
    expect(await page.evaluate(id => window.store.moveTabToNewWindow(id), shared)).toBe(false)
    await expect(page.locator('.file-edit-form textarea')).toHaveValue('draft')
    // Search treats punctuation literally. A shorter edit must not leave
    // the selection past the last match or steal focus from the editor.
    const editorText = page.locator('.file-edit-form textarea')
    const search = page.locator('.file-edit-form .simple-editor-search')
    const counter = search.locator('b')
    await editorText.fill('Draft. draft! DRAFT.')
    await search.locator('input').fill('draft.')
    await expect(counter).toHaveText('1/2')
    await search.locator('.anticon-arrow-down').click()
    await expect(counter).toHaveText('2/2')
    await expect.poll(() => editorText.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('DRAFT.')
    await editorText.fill('draft.')
    await expect(counter).toHaveText('1/1')
    await expect(editorText).toBeFocused()
    await search.locator('.anticon-arrow-up').click()
    await expect.poll(() => editorText.evaluate(el => el.selectionStart)).toBe(0)
    await editorText.fill('draft')
    await expect(counter).toHaveText('0/0')

    // Closing the dialog doesn't complete a pending save. Open also
    // downloads outside the transfer queue. Hold each operation in turn.
    for (const method of ['writeFile', 'openWithDefaultApp']) {
      await page.evaluate(({ id, method }) => {
        const pane = window.refs.get('sftp-' + id)
        const client = pane.sftp
        const original = client[method]
        let finish
        client[method] = () => new Promise(resolve => { finish = resolve })
        const editor = window.refsStatic.get('text-editor')
        const file = pane.state.remote.find(file => file.name === 'draft.txt')
        const task = method === 'writeFile'
          ? editor.handleSubmit({ text: 'changed' })
          : window.filesRef.get('file-' + file.id).openFileWithDefaultApp()
        if (method === 'writeFile') editor.cancel()
        client[method] = original
        window.finishAction = () => {
          finish(true)
          delete window.finishAction
          return task
        }
      }, { id: shared, method })
      await expect(page.locator('.file-edit-form')).toBeHidden()
      if (method === 'writeFile') await editWarning(page).locator('.message-close').click()
      expect(await page.evaluate(id => window.store.moveTabToWindow(id, 'expired-ticket'), shared)).toBe(false)
      const warning = page.locator('.message-item.warning').filter({ hasText: 'Wait for file transfers' })
      await expect(warning).toBeVisible()
      await warning.locator('.message-close').click()
      await page.evaluate(() => window.finishAction())
      await page.waitForFunction(id => !window.refs.get('sftp-' + id).state.remoteLoading, shared)
    }
    await page.evaluate(id => window.store.updateTab(id, { pane: 'terminal' }), shared)

    const files = await open('files', true)
    // The previous pane shows the same file until React switches sessions.
    await expect(page.locator(`.session-${files}.session-current .file-list.remote [title="sample.bin"]`).first()).toBeVisible({ timeout: 15000 })
    const localPath = path.join(root, 'download.bin')
    await page.evaluate(({ tabId, localPath }) =>
      window.store.mcpSftpDownload({ tabId, remotePath: '/sample.bin', localPath }), { tabId: files, localPath })
    await expect.poll(() => fs.existsSync(localPath) && fs.readFileSync(localPath).equals(contents)).toBe(true)
    await expect.poll(() => page.evaluate(() => window.store.fileTransfers.length)).toBe(0)
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    for (const [stage, error] of [['open', 'Unable to open session channel'], ['transfer-new', 'Connection lost']]) {
      await app.evaluate(interposeSessionPort, stage)
      await page.evaluate(({ tabId, localPath }) =>
        window.store.mcpSftpDownload({ tabId, remotePath: '/sample.bin', localPath }), {
        tabId: files, localPath: path.join(root, stage + '.bin')
      })
      await expect(page.getByText(error, { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => window.store.fileTransfers.length)).toBe(0)
    }
    expect(pageErrors).toEqual([])
    // SFTP-only tabs reopen their file channel on the same authenticated
    // SSH connection. Closing the new tab must still release that connection.
    fs.mkdirSync(path.join(remote, 'folder'))
    fs.writeFileSync(path.join(remote, 'folder', 'inside.txt'), 'moved')
    await page.evaluate(id => window.refs.get('sftp-' + id).remoteList(false, '/folder'), files)
    await expect(page.locator('.session-current .file-list.remote [title="inside.txt"]').first()).toBeVisible()
    const localAddress = '.session-current .sftp-local-section .sftp-title input'
    const localFolder = await page.locator(localAddress).inputValue()
    expect(localFolder).toBeTruthy()
    await checkEditorBlocksMove(page, files, 'inside.txt', 'moved')
    const previous = [...clients]
    const opened = app.waitForEvent('window')
    expect(await page.evaluate(id => window.store.moveTabToNewWindow(id), files)).toBe(true)
    const moved = await opened
    await expect(moved.locator('.session-current .file-list.remote [title="inside.txt"]').first()).toBeVisible()
    await expect(moved.locator('.session-current .sftp-remote-section .sftp-title input')).toHaveValue('/folder')
    await expect(moved.locator(localAddress)).toHaveValue(localFolder)
    expect([...clients].every(client => previous.includes(client))).toBe(true)
    expect(clients.size).toBe(2)
    await moved.evaluate(id => window.store.delTab(id), files)
    await expect.poll(() => clients.size).toBe(1)
    expect(await app.evaluate(() => global.sessionWebSockets)).toEqual([])
  } finally {
    await app?.close()
    for (const client of clients) client.end()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('FTP keeps its worker, account and folders on detach and drop into an existing window', async () => {
  test.setTimeout(90000)
  const local = path.join(appOptions.env.TEMP, 'local')
  const remote = path.join(appOptions.env.TEMP, 'remote')
  fs.mkdirSync(local)
  for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(local, `item-${i}.txt`), '')
  fs.mkdirSync(path.join(remote, 'folder'), { recursive: true })
  fs.writeFileSync(path.join(remote, 'folder', 'sample.txt'), 'sample')
  fs.writeFileSync(path.join(remote, 'folder', 'other.txt'), 'other')
  const pasv = randomInt(20000, 48000)
  const server = new FtpSrv({
    url: 'ftp://127.0.0.1:0',
    pasv_url: '127.0.0.1',
    pasv_min: pasv,
    pasv_max: pasv + 32,
    endOnProcessSignal: false,
    log: { child () { return this }, info () {}, debug () {}, trace () {}, warn () {}, error () {} }
  })
  let logins = 0
  let holdDownload = false
  let resume
  server.on('login', ({ username, password }, resolve, reject) => {
    logins++
    if (username !== 'tester' || password !== 'fixture') return reject(new Error('Invalid account'))
    if (holdDownload) {
      holdDownload = false
      resume = () => resolve({ root: remote })
    } else resolve({ root: remote })
  })
  await server.listen()
  let app
  try {
    app = await electron.launch(appOptions)
    const first = await app.firstWindow()
    await first.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened && window.store.activeTabId)
    const id = await first.evaluate(port => window.store.addTab({
      type: 'ftp', host: '127.0.0.1', port, user: 'tester', password: 'fixture', startDirectory: '/'
    }), server.server.address().port)
    const tab = `.v1 .tab[data-id="${id}"]`
    const listing = page => page.locator('.session-current .file-list.remote')
    await expect(listing(first).locator('.real-file-item[title="folder"]')).toBeVisible({ timeout: 15000 })
    const token = await first.evaluate(async ({ id, local }) => {
      const pane = window.refs.get('sftp-' + id)
      await Promise.all([pane.localList(false, local), pane.remoteList(false, '/folder')])
      return pane.sessionEndpoint.attachToken
    }, { id, local })
    expect(token).toBeTruthy()
    const check = async page => {
      await expect(listing(page).locator('.real-file-item[title="sample.txt"]')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.session-current .sftp-local-section .sftp-title input')).toHaveValue(local)
      await expect(page.locator('.session-current .sftp-remote-section .sftp-title input')).toHaveValue('/folder')
      expect(await page.evaluate(id => {
        const pane = window.refs.get('sftp-' + id)
        return [window.store.activeTabId, pane.props.tab.sftpCreated, pane.sessionEndpoint.attachToken]
      }, id)).toEqual([id, true, token])
    }
    await check(first)
    // Virtual scrolling unmounts the editing row. Its draft belongs to
    // the pane, so scrolling back should let the user finish the rename.
    const localList = first.locator('.session-current .file-list.local .sftp-table-content')
    const rename = localList.locator('.sftp-item input')
    await localList.locator('.real-file-item').first().evaluate(el => window.filesRef.get(el.id).doRename())
    await rename.fill('renaming.txt')
    const scrollBack = async () => {
      await localList.evaluate(el => { el.scrollTop = el.scrollHeight })
      await expect(rename).toHaveCount(0)
      await localList.evaluate(el => { el.scrollTop = 0 })
      await expect(rename).toHaveValue('renaming.txt')
    }
    await scrollBack()
    // Recreating the row during a pending save must not submit it twice.
    await first.evaluate(() => {
      const original = window.fs.rename
      const waiting = new Promise(resolve => { window.finishSave = resolve })
      window.saveCount = 0
      window.fs.rename = async (...args) => {
        window.saveCount++
        await waiting
        window.fs.rename = original
        return original(...args)
      }
    })
    await rename.blur()
    await scrollBack()
    await rename.blur()
    expect(await first.evaluate(() => {
      window.finishSave()
      return window.saveCount
    })).toBe(1)
    await expect.poll(() => fs.existsSync(path.join(local, 'renaming.txt'))).toBe(true)
    await checkEditorBlocksMove(first, id, 'sample.txt', 'sample')
    // Only the worker still has the original credentials.
    await first.evaluate(id => window.store.updateTab(id, { password: '' }), id)
    // A completed upload can still have a debounced refresh queued when
    // its transfer leaves the queue. The snapshot must include that result.
    fs.writeFileSync(path.join(remote, 'folder', 'uploaded.txt'), 'uploaded')
    // A late editor save cannot start while the destination is claiming
    // the tab. A rejected offer leaves the source's file channel usable.
    const rejected = await first.evaluate(async id => {
      const run = window.pre.runGlobalAsync
      const pane = window.refs.get('sftp-' + id)
      const confirm = pane.confirmDelete
      let error
      const listed = []
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name === 'offerTab' && args[1]) {
          listed.push(args[1].snapshot.remoteFiles.some(file => file.name === 'uploaded.txt'))
          const file = pane.state.remote.find(f => f.name === 'sample.txt')
          window.filesRef.get('file-' + file.id).editWithElecterm()
          await pane.sftp.writeFile('/late.txt', 'late')
            .catch(err => { error = err.message })
        }
        return run(name, ...args)
      }
      try {
        window.store.remoteList(id)
        const moved = await window.store.moveTabToWindow(id, 'expired-ticket')
        // Start another move during deletion, before its delayed refresh.
        pane.confirmDelete = async () => true
        const removing = pane.delFiles('remote', [pane.state.remote.find(f => f.name === 'uploaded.txt')])
        await window.store.moveTabToWindow(id, 'expired-ticket')
        await removing
        return { moved, listed, error }
      } finally {
        pane.confirmDelete = confirm
        window.pre.runGlobalAsync = run
      }
    }, id)
    expect(rejected).toEqual({ moved: false, listed: [true, false], error: 'The FTP tab is moving. Try again after the move.' })
    expect(fs.existsSync(path.join(remote, 'late.txt'))).toBe(false)
    expect(await first.evaluate(() => window.store.textEditorRequested)).toBe(false)
    const read = page => page.evaluate(id => window.refs.get('sftp-' + id).sftp.readFile('/folder/sample.txt'), id)
    expect(await read(first)).toBe('sample')

    // The user can open the built-in editor while another window is
    // starting. Its Save button still needs the original file row.
    const editorMove = first.evaluate(async id => {
      const run = window.pre.runGlobalAsync
      let offered = false
      window.pre.runGlobalAsync = async (name, ...args) => {
        if (name === 'moveTabToNewWindow') {
          const file = window.refs.get('sftp-' + id).state.remote.find(f => f.name === 'sample.txt')
          window.filesRef.get('file-' + file.id).editWithElecterm()
          return new Promise(resolve => { window.finishDetach = () => resolve('expired-ticket') })
        }
        if (name === 'offerTab') offered = !!args[1]
        return run(name, ...args)
      }
      try {
        await window.store.moveTabToNewWindow(id)
        return offered
      } finally {
        window.pre.runGlobalAsync = run
        delete window.finishDetach
      }
    }, id)
    await first.waitForFunction(() => window.refsStatic.get('text-editor')?.state.text === 'sample')
    // A queued listing refresh can replace the row while the editor is open.
    await first.evaluate(id => window.refs.get('sftp-' + id).remoteList(), id)
    await first.waitForFunction(() => !window.filesRef.has(window.refsStatic.get('text-editor').state.id))
    await first.evaluate(() => window.finishDetach())
    expect(await editorMove).toBe(false)
    await first.evaluate(() => window.refsStatic.get('text-editor').cancel())
    const hidden = await first.evaluate(id => {
      const pane = window.refs.get('sftp-' + id)
      const hidden = !pane.state.remoteShowHiddenFile
      pane.toggleShowHiddenFile('remote')
      pane.setState({ remoteKeyword: 'sample' })
      return hidden
    }, id)
    const checkFilter = async page => {
      await expect(page.locator('.session-current .sftp-remote-section .sftp-keyword-bar-text')).toHaveValue('sample')
      await expect(listing(page).locator('.real-file-item[title="other.txt"]')).toHaveCount(0)
      expect(await page.evaluate(id => window.refs.get('sftp-' + id).state.remoteShowHiddenFile, id)).toBe(hidden)
    }
    await checkFilter(first)

    // FTP authenticates for each operation, including LIST. Moving the
    // existing listing must not contact the server.
    const beforeDetach = logins
    const opened = app.waitForEvent('window')
    expect(await first.evaluate(id => window.store.moveTabToNewWindow(id), id)).toBe(true)
    const detached = await opened
    await expect(first.locator(tab)).toHaveCount(0)
    await check(detached)
    await checkFilter(detached)
    expect(logins).toBe(beforeDetach)

    // Hold the real download in login while trying to move its tab again.
    const toPath = path.join(local, 'download.txt')
    holdDownload = true
    await detached.evaluate(({ id, toPath }) => window.store.addTransferList([{
      id: 'download',
      tabId: id,
      typeFrom: 'remote',
      typeTo: 'local',
      fromPath: '/folder/sample.txt',
      toPath,
      fromFile: { size: 6 }
    }]), { id, toPath })
    await expect.poll(() => !!resume).toBe(true)
    expect(await detached.evaluate(id => window.store.moveTabToNewWindow(id), id)).toBe(false)
    expect(app.windows()).toHaveLength(2)
    resume()
    await expect.poll(() => detached.evaluate(() => window.store.fileTransfers.length)).toBe(0)
    expect(fs.readFileSync(toPath, 'utf8')).toBe('sample')

    const beforeDrop = logins
    // Lose the first control port after claiming. The destination must
    // recover the same account and listing without using tab credentials.
    const target = await app.browserWindow(first)
    await app.evaluate(interposeSessionPort, { windowId: await target.evaluate(win => win.id), dropAt: 'open' })
    const payload = await detached.locator(tab).evaluate(el => {
      const dataTransfer = new window.DataTransfer()
      el.dispatchEvent(new window.DragEvent('dragstart', { bubbles: true, dataTransfer }))
      return dataTransfer.getData('fromTab')
    })
    expect(payload).not.toContain(token)
    await first.locator('.v1 .tab').first().evaluate((el, payload) => {
      const dataTransfer = new window.DataTransfer()
      dataTransfer.setData('fromTab', payload)
      el.dispatchEvent(new window.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    }, payload)
    await expect(detached.locator(tab)).toHaveCount(0, { timeout: 15000 })
    await check(first)
    expect(await app.evaluate(() => !!global.dropTestAttachment)).toBe(true)
    await checkFilter(first)
    expect(logins).toBe(beforeDrop)
    await first.locator('.session-current .sftp-remote-section .sftp-keyword-bar-text').press('Escape')
    await expect(listing(first).locator('.real-file-item[title="other.txt"]')).toBeVisible()
    const closed = detached.waitForEvent('close')
    await detached.evaluate(() => { window.pre.runGlobalAsync('closeApp', 'exit') })
    await closed
    expect(await read(first)).toBe('sample')
    fs.writeFileSync(path.join(remote, 'folder', 'new.txt'), 'new')
    await first.evaluate(id => window.refs.get('sftp-' + id).remoteList(), id)
    await expect(listing(first).locator('.real-file-item[title="new.txt"]')).toBeVisible()

    // Reload clears the draft even if the cleared password prevents a new listing.
    await first.evaluate(id => window.refs.get('sftp-' + id).remoteDom.newItem(false), id)
    await expect(listing(first).locator('.sftp-item input')).toBeVisible()
    await first.evaluate(id => window.refs.get('sftp-' + id).handleReloadRemoteSftp(), id)
    await first.waitForFunction(id => {
      const pane = window.refs.get('sftp-' + id)
      return !pane.ftpBusy && !pane.props.tab.sftpCreated
    }, id, { timeout: 10000 })
    expect(await first.evaluate(id => window.refs.get('sftp-' + id).editingFile, id)).toBe(false)
  } finally {
    await app?.close()
    await server.close()
  }
})

test('VNC exchanges the RFB greeting through the global proxy', async () => {
  const proxy = http.createServer()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-vnc-proxy-'))
  let reply = ''
  const sockets = new Set()
  proxy.on('connect', (request, socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    // Other app traffic can use the global proxy during startup.
    if (request.url !== 'display.invalid:5901') return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    socket.on('data', data => { reply += data })
    socket.write('HTTP/1.1 200 OK\r\n\r\nRFB 003.008\n')
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  let app
  try {
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(proxy => {
      window.store.updateConfig({ enableGlobalProxy: true, proxy })
      window.store.addTab({ type: 'vnc', host: 'display.invalid', port: 5901 })
    }, `http://127.0.0.1:${proxy.address().port}`)
    await expect.poll(() => reply, { timeout: 15000 }).toBe('RFB 003.008\n')
  } finally {
    await app?.close()
    for (const socket of sockets) socket.destroy()
    proxy.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('SPICE sends a link header on demand and the remote viewer waits for input', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-graphics-'))
  const sockets = new Set()
  let header = ''
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('data', bytes => {
      header = (header + bytes.toString('ascii', 0, 4)).slice(0, 4)
    })
  })
  let app
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    app = await electron.launch(isolatedAppOptions(root))
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.et.wsOpened)
    await page.evaluate(() => {
      window.store.addTab({ type: 'electerm-remote', host: '127.0.0.1' })
    })
    await expect(page.locator('.session-current .remote-wait input')).toBeVisible()
    expect(await page.evaluate(() => !!(window.novnc || window.spiceHtml5))).toBe(false)
    await page.evaluate(port => {
      window.store.addTab({ type: 'spice', host: '127.0.0.1', port })
    }, server.address().port)
    // This listener reads only the link header. The mount has no size until
    // a server supplies a display surface.
    await expect(page.locator('.session-current .spice-session-wrap')).toBeVisible()
    await expect(page.locator('.session-current .spice-session-mount')).toBeAttached()
    await expect.poll(() => header, { timeout: 15000 }).toBe('REDQ')
    expect(await page.evaluate(() => !!window.novnc)).toBe(false)
  } finally {
    await app?.close()
    for (const socket of sockets) socket.destroy()
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
