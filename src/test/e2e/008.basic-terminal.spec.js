const { _electron: electron, test: it, expect } = require('@playwright/test')
const { describe } = it
it.setTimeout(100000)
const os = require('os')
const { once } = require('node:events')
const delay = require('./common/wait')
const { basicTerminalTest } = require('./common/basic-terminal-test')
const platform = os.platform()
const isWin = platform.startsWith('win')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const fs = require('node:fs/promises')
const path = require('node:path')
const {
  startTestSshServer, stopTestSshServer, ensureKnownHostsEntry, TEST_USERNAME, TEST_PASSWORD
} = require('../integration/lib/ssh-test-server')
// if (!process.env.LOCAL_TEST && isOs('darwin')) {
//   return
// }

describe('terminal', function () {
  it('pastes clipboard images only into SSH over SFTP with Alt+V', async () => {
    const rootDir = path.join(appOptions.env.TEMP, 'remote')
    const tmp = path.join(rootDir, 'tmp')
    await fs.mkdir(tmp, { recursive: true })
    let received = ''
    let fileChannel
    let shell
    const server = await startTestSshServer({
      port: 0,
      rootDir,
      onSftp: channel => { fileChannel = channel },
      onShell: channel => {
        shell = channel
        channel.on('data', data => { received += data })
      }
    })
    let app
    try {
      const { port } = server.address()
      ensureKnownHostsEntry(port, () => {}, appOptions.env.HOME)
      app = await electron.launch(appOptions)
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
      const png = (await page.screenshot()).toString('base64')
      // Isolate the clipboard from the host and other Playwright workers.
      await page.evaluate(png => {
        const { runSync, runGlobalAsync } = window.pre
        window.pre.runSync = (name, ...args) => name === 'hasClipboardImage' ? !!window.testPng : runSync(name, ...args)
        window.pre.runGlobalAsync = (name, ...args) => name === 'readClipboardPng' ? window.testPng : runGlobalAsync(name, ...args)
        window.testPng = png
        const { term, attachAddon } = window.refs.get('term-' + window.store.activeTabId)
        attachAddon.dispose()
        // Make unhandled Alt+V emit ESC v even on macOS, where Option can
        // otherwise enter a layout-specific character.
        term.options.macOptionIsMeta = true
        term.focus()
        window.localInput = []
        term.onData(data => window.localInput.push(data))
      }, png)
      await page.keyboard.press('Alt+v')
      expect(await page.evaluate(() => window.localInput)).toContain('\x1bv')
      // Open the file pane so Alt+V can reuse its SFTP channel.
      const id = await page.evaluate(opts => window.store.addTab(opts), {
        sshSftpSplitView: true,
        type: 'ssh',
        host: '127.0.0.1',
        port,
        username: TEST_USERNAME,
        password: TEST_PASSWORD
      })
      await page.waitForFunction(id => window.refs.get('term-' + id)?.attachAddon?.hasReceivedInitialData, id)
      await page.waitForFunction(id => window.refs.get('sftp-' + id)?.sftp, id)
      // Simulate an application that does not echo input.
      shell.write = () => true
      // Simulate MaxSessions 2. Only the existing shell and file pane fit.
      const [client] = server._clients
      const [acceptSession] = client.listeners('session')
      client.removeAllListeners('session')
      client.on('session', (accept, reject) => reject())
      await page.evaluate(id => {
        const pane = window.refs.get('term-' + id)
        pane.resetTypedLine()
        const { term } = pane
        // Force old lines to drop as soon as the bottom row scrolls.
        term.options.scrollback = 0
        term.options.macOptionIsMeta = true
        term.focus()
        return new Promise(resolve => term.write('\x1b[?1049h\x1b[?2004h', resolve))
      }, id)
      received = ''
      await page.keyboard.press('Alt+v')
      await expect.poll(() => received).toContain('\x1b[201~')
      const [file] = await fs.readdir(tmp)
      expect(file).toMatch(/^electerm-[\da-f-]+\.png$/)
      expect(received).toBe('\x1b[200~/tmp/' + file + '\x1b[201~')
      expect((await fs.readFile(path.join(tmp, file))).toString('base64')).toBe(png)
      expect(server._clients.size).toBe(1)
      expect(await page.evaluate(id => window.refs.get('sftp-' + id).sftp.realpath('/'), id)).toBe('/')
      // Ctrl+D on a line containing a pasted path is not an empty-line EOF.
      await page.keyboard.press('Control+d')
      await expect.poll(() => received).toContain('\x04')
      expect(await page.evaluate(id => window.refs.get('term-' + id).isUserTypeExit(), id)).toBe(false)

      // The original prompt can go away without a single outgoing keystroke.
      for (const [name, output] of [
        ['detach', ''],
        ['password', '\r\nPassword: '],
        ['shell', '\x1b[?1049l\x1b[999;1Himage> '],
        ['shorter', '\r\x1b[K> '],
        ['plain', '\r\n[user@host ~]$ '],
        ['repeat', '\r\n[user@host ~]$ '],
        ['field', ' Destination: '],
        ['prompt', '\x1b]633;A\x07']
      ]) {
        received = ''
        const path = '/tmp/' + name + '.png'
        await page.evaluate(async ({ id, output, path }) => {
          const pane = window.refs.get('term-' + id)
          const { sftp } = window.refs.get('sftp-' + id)
          const upload = sftp.uploadClipboardImage
          try {
            sftp.uploadClipboardImage = async () => {
              if (output) {
                // SFTP can finish while the last PTY frame is still buffered.
                pane.attachAddon.onMsg({ data: '\x1b[0m' })
                pane.attachAddon.onMsg({ data: output })
              } else {
                pane.socket.attached = false
              }
              return path
            }
            await pane.pasteClipboardImage()
          } finally {
            pane.socket.attached = true
            sftp.uploadClipboardImage = upload
          }
        }, { id, output, path })
        await expect(page.locator('.message-item.warning').filter({ hasText: path })).toBeVisible()
        expect(received).toBe('')
      }

      // Do not append a late upload to a different command on the same socket.
      // Shift+F3 sends the same bytes as a cursor position report.
      for (const [key, input] of [['Control+c', '\x03echo hello'], ['Shift+F3', '\x1b[1;2R']]) {
        received = ''
        const path = '/tmp/' + key + '.png'
        await page.evaluate(({ id, path }) => {
          const { sftp } = window.refs.get('sftp-' + id)
          const upload = sftp.uploadClipboardImage
          window.finishUpload = null
          sftp.uploadClipboardImage = () => new Promise(resolve => {
            sftp.uploadClipboardImage = upload
            window.finishUpload = () => resolve(path)
          })
        }, { id, path })
        await page.keyboard.press('Alt+v')
        await page.waitForFunction(() => !!window.finishUpload)
        await page.keyboard.press(key)
        if (key === 'Control+c') await page.keyboard.type('echo hello')
        await expect.poll(() => received).toBe(input)
        await page.evaluate(() => window.finishUpload())
        await expect(page.locator('.message-item.warning').filter({ hasText: path })).toBeVisible()
        expect(received).toBe(input)
      }

      // The server can expire the SFTP subsystem while the shell and the
      // file pane's desktop IPC connection both remain open.
      client.removeAllListeners('session')
      client.on('session', acceptSession)
      const closed = once(fileChannel, 'close')
      fileChannel.end()
      await closed
      expect(await page.evaluate(id => window.refs.get('sftp-' + id).sftp.ws.connected, id)).toBe(true)
      await page.keyboard.press('Control+c')
      await expect.poll(() => received.endsWith('\x03')).toBe(true)
      expect(await page.evaluate(id => {
        const { attachAddon } = window.refs.get('term-' + id)
        attachAddon._recordLineBaseline()
        return attachAddon._lineHasUnsubmittedInput()
      }, id)).toBe(false)
      received = ''
      await page.keyboard.press('Alt+v')
      await expect.poll(() => received).toContain('\x1b[201~')
      const other = (await fs.readdir(tmp)).find(name => name !== file)
      expect(received).toBe('\x1b[200~/tmp/' + other + '\x1b[201~')
      // The server never echoes the path. A keepalive must not submit it.
      expect(await page.evaluate(id => {
        const { attachAddon } = window.refs.get('term-' + id)
        return attachAddon._lineHasUnsubmittedInput()
      }, id)).toBe(true)

      // The echo of a command typed before Alt+V can arrive during upload.
      for (const [command, edit, echo = command] of [
        ['cat '],
        ['cat ', 'paste'],
        ['cat ', null, 'cat \x1b[90mold.png\x1b[0m\x1b[7D'],
        ['分析图片 '],
        ['a'.repeat(180)],
        ['cat x', 'Backspace', '\b \b'],
        ['cat ' + 'a'.repeat(180) + ' x', 'Backspace', '\b \b'],
        ['cat 🖼', 'Backspace', '\r$ cat \x1b[K'],
        ['cat old.png', 'Control+w', '\r$ cat \x1b[K'],
        ['cat old', 'Alt+Backspace', '\rλ cat \x1b[K'],
        ['cta', 'transpose', '\r$ cat \x1b[K'],
        ['ls', 'cycle', '\r$ echo \x1b[K'],
        ['cat old.png', 'history', '\r$ cat \x1b[K'],
        ['echo ', 'recall', 'echo '],
        ['cat ""', 'ArrowLeft', '\b'],
        ['base6', 'Tab', '4 '],
        ['base6', 'tabArgs', '4 -w 0 '],
        ['cat old.pn', 'completed', '\r$ cat \x1b[K'],
        ['base6', 'tabBeforeEcho', 'base64 '],
        ['echo ""', 'insert', '\bfile://"\b'],
        ['echo ""', 'delayed', 'echo ""\bfile://"\b'],
        ['cat x', 'replace', '\by '],
        ['cat x', 'combined', 'cat x\b \by '],
        ['cat x', 'Control+u', '\r$ \x1b[K'],
        ['cat x', 'clear', '\r$ \x1b[K'],
        ['old.png', 'kill', '\r$ \x1b[K'],
        ['cat file', 'word', '\r$ cat \x1b[K'],
        ['aaa', 'repeat', '\r$ \x1b[K'],
        ['cat old', 'partial', 'ld\r$ \x1b[K'],
        ['ls ', 'quick'],
        ['cat ', 'split', 'at ']
      ]) {
        received = ''
        await page.keyboard.press('Control+c')
        const quick = edit === 'quick' || edit === 'split'
        if (edit === 'recall') {
          await page.evaluate(id => new Promise(resolve => {
            window.refs.get('term-' + id).term.write('\r\nλ ', resolve)
          }), id)
          await page.keyboard.press('ArrowUp')
          await page.keyboard.press('Space')
        } else if (edit === 'history') {
          await page.keyboard.press('ArrowUp')
        } else if (edit === 'paste') {
          await page.evaluate(({ id, command }) => {
            window.refs.get('term-' + id).term.paste(command)
          }, { id, command })
        } else if (quick) {
          await page.evaluate(({ id, command }) => {
            window.refs.get('term-' + id).runQuickCommand(command, true)
          }, { id, command })
        } else if (command === 'cat ') await page.keyboard.type(command)
        else await page.keyboard.insertText(command)
        const input = edit === 'paste' ? '\x1b[200~' + command + '\x1b[201~' : edit === 'recall' ? '\x1b[A ' : command
        if (edit === 'history') await expect.poll(() => received).toContain('\x1b[A')
        else await expect.poll(() => received).toBe('\x03' + input)
        if (edit === 'split') {
          await page.evaluate(id => {
            const { attachAddon } = window.refs.get('term-' + id)
            attachAddon.onMsg({ data: 'c' })
            return new Promise(attachAddon._drainOutput)
          }, id)
        } else if (edit === 'tabBeforeEcho') {
          await page.evaluate(id => new Promise(resolve => {
            window.refs.get('term-' + id).term.write('\r\n$ ', resolve)
          }), id)
          await page.keyboard.press('Tab')
        } else if (edit === 'delayed') {
          await page.keyboard.press('ArrowLeft')
          await page.keyboard.type('file://')
        } else if (edit === 'combined') {
          await page.keyboard.press('Backspace')
          await page.keyboard.type('y ')
        } else if (edit && !quick && edit !== 'paste' && edit !== 'recall') {
          const prompt = edit === 'Alt+Backspace' ? 'λ ' : '$ '
          await page.evaluate(({ id, prompt, command }) => new Promise(resolve => {
            window.refs.get('term-' + id).term.write('\r\n' + prompt + command, resolve)
          }), { id, prompt, command: edit === 'partial' ? 'cat o' : command })
          if (edit === 'completed') {
            await page.keyboard.press('Tab')
            await page.evaluate(id => new Promise(resolve => {
              window.refs.get('term-' + id).term.write('g ', resolve)
            }), id)
          }
          const keys = {
            completed: ['Control+w'],
            history: ['Control+w'],
            transpose: ['Control+t', 'Space'],
            cycle: ['ArrowUp', 'Space'],
            partial: ['Control+u'],
            tabArgs: ['Tab'],
            clear: ['Backspace', 'Control+u'],
            kill: ['Control+a', 'Control+k'],
            word: ['Alt+ArrowLeft', 'Control+k'],
            repeat: ['Backspace', 'Backspace', 'Backspace'],
            replace: ['Backspace'],
            insert: ['ArrowLeft']
          }
          for (const key of keys[edit] || [edit]) await page.keyboard.press(key)
          if (edit === 'replace') await page.keyboard.type('y ')
          if (edit === 'insert') await page.keyboard.type('file://')
          if (edit === 'tabArgs') await page.keyboard.type('-w 0 ')
          await expect.poll(() => received.length).toBeGreaterThan(edit === 'history' ? 4 : command.length + 1)
        }
        await page.evaluate(({ id, echo }) => {
          const { sftp } = window.refs.get('sftp-' + id)
          const upload = sftp.uploadClipboardImage
          sftp.uploadClipboardImage = async () => {
            sftp.uploadClipboardImage = upload
            const { attachAddon } = window.refs.get('term-' + id)
            attachAddon.onMsg({ data: echo })
            // An application can request mouse motion with no button down.
            attachAddon.sendToServer('\x1b[<35;3;1M')
            attachAddon.sendToServer(Uint8Array.of(27, 91, 77, 67, 35, 33))
            attachAddon.sendToServer(new Uint8Array(0))
            return '/tmp/echo.png'
          }
        }, { id, echo })
        await page.keyboard.press('Alt+v')
        await expect.poll(() => received).toContain('\x1b[<35;3;1M\x1b[MC#!\x1b[200~/tmp/echo.png\x1b[201~')
      }

      // A direct quick-command submission consumes its input-only first step.
      await page.keyboard.press('Control+c')
      await page.evaluate(id => {
        const pane = window.refs.get('term-' + id)
        pane.runQuickCommand('echo ', true)
        pane.runQuickCommand('ok')
      }, id)
      await page.keyboard.press('Control+d')
      await expect.poll(() => received.endsWith('echo ok\r\x04')).toBe(true)
      expect(await page.evaluate(id => window.refs.get('term-' + id).isUserTypeExit(), id)).toBe(true)

      // Alt+Right takes the shortcut handler's direct route around onData.
      await page.keyboard.press('Control+c')
      await page.keyboard.type('abc')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Alt+ArrowRight')
      await page.keyboard.press('Control+u')
      await page.keyboard.press('Control+d')
      await expect.poll(() => received.endsWith('\x15\x04')).toBe(true)
      expect(await page.evaluate(id => window.refs.get('term-' + id).isUserTypeExit(), id)).toBe(true)

      // Neither an un-echoed read nor an already echoed Ctrl+U can explain
      // a shorter prompt replacing the previous one.
      for (const [before, after, erase] of [['From: ', 'To: ', false], ['File> ', '> ', true]]) {
        await page.keyboard.press('Control+c')
        const render = text => page.evaluate(({ id, text }) => new Promise(resolve => {
          window.refs.get('term-' + id).term.write(text, resolve)
        }), { id, text })
        await render('\r\n' + before)
        await page.keyboard.type('old.png')
        if (erase) {
          await render('old.png')
          await page.keyboard.press('Control+u')
          await render('\r\x1b[K' + before)
        }
        const path = '/tmp/wrong-' + erase + '.png'
        await page.evaluate(async ({ id, after, path }) => {
          const pane = window.refs.get('term-' + id)
          const { sftp } = window.refs.get('sftp-' + id)
          sftp.uploadClipboardImage = async () => {
            pane.attachAddon.onMsg({ data: '\r\x1b[K' + after })
            return path
          }
          await pane.pasteClipboardImage()
        }, { id, after, path })
        await expect(page.locator('.message-item.warning').filter({ hasText: path })).toBeVisible()
      }

      // A failed upload must not paste a path or submit anything.
      await page.evaluate(id => window.refs.get('sftp-' + id).closeRemote(), id)
      await fs.rename(tmp, path.join(rootDir, 'moved'))
      received = ''
      await page.keyboard.press('Alt+v')
      await expect(page.locator('.message-item.error')).toContainText('Image paste failed')
      expect(received).toBe('')

      await page.evaluate(() => { window.testPng = '' })
      received = ''
      await page.keyboard.press('Alt+v')
      await expect.poll(() => received).toBe('\x1bv')

      // An SSH bookmark with SFTP switched off must also keep the key.
      await page.evaluate(({ id, png }) => {
        window.testPng = png
        window.store.updateTab(id, { enableSftp: false })
      }, { id, png })
      await page.waitForFunction(id => window.refs.get('term-' + id).props.tab.enableSftp === false, id)
      received = ''
      await page.keyboard.press('Alt+v')
      await expect.poll(() => received).toBe('\x1bv')
    } finally {
      await app?.close()
      await stopTestSshServer(server)
    }
  })

  it('keeps keyboard input in the paste confirmation over a full-screen terminal (#5021)', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
      // Both panes have document-level shortcuts that must leave the dialog alone.
      await page.evaluate(() => {
        const { store } = window
        store.updateTab(store.activeTabId, { sshSftpSplitView: true })
        store.rightPanelTab = 'info'
        store.rightPanelVisible = true
        store.setRightPanelPinned(true)
      })
      const panel = page.locator('.right-side-panel-pinned')
      await expect(panel).toBeVisible()
      await expect(page.locator('.session-current .sftp-section')).toBeVisible()
      const text = 'paste preview\n'.repeat(40)
      const input = await page.evaluateHandle(async text => {
        const { term, attachAddon } = window.refs.get('term-' + window.store.activeTabId)
        // Isolate the terminal from shell startup and the system clipboard.
        attachAddon.dispose()
        window.pre.readClipboard = () => text
        // Enter vi's alternate screen with bracketed paste and focus reports off.
        await new Promise(resolve => term.write('\x1b[?1049h\x1b[?2004l\x1b[?1004l', resolve))
        term.focus()
        const sent = []
        term.onData(data => sent.push(data))
        return sent
      }, text)
      const sentText = () => input.evaluate(chunks => chunks.join(''))
      const terminal = page.locator('.session-current .xterm-helper-textarea')
      const modal = page.locator('.custom-modal-wrap').filter({ has: page.locator('.paste-text') })
      const ok = modal.locator('.custom-modal-ok-btn')
      const editor = modal.getByRole('textbox')
      const paste = async () => {
        await expect(terminal).toBeFocused()
        await page.keyboard.press(platform === 'darwin' ? 'Meta+v' : 'Control+Shift+v')
        await expect(ok).toBeFocused()
        await expect(editor).toHaveValue(text)
      }

      await paste()
      await page.keyboard.press('Tab')
      await expect(modal.locator('.custom-modal-close')).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(ok).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(modal.locator('.custom-modal-cancel-btn')).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(editor).toBeFocused()
      await editor.fill('discard this edit')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(modal).toHaveCount(0)
      expect(await sentText()).toBe('')

      await paste()
      await editor.fill('discard this too')
      await editor.click({ button: 'right' })
      await page.keyboard.press('Escape')
      await expect(modal).toHaveCount(0)
      await expect(page.locator('.ant-dropdown:visible')).toHaveCount(0)
      await expect(panel).toBeVisible()
      expect(await sentText()).toBe('')

      await paste()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Space')
      await expect(modal).toHaveCount(0)
      expect(await sentText()).toBe('')

      await paste()
      await page.evaluate(() => { window.pre.readClipboard = () => 'changed clipboard' })
      await page.keyboard.press('Enter')
      await expect(modal).toHaveCount(0)
      await expect(terminal).toBeFocused()
      expect(await sentText()).toBe(text.replace(/\n/g, '\r'))
    } finally {
      await app.close()
    }
  })

  it('pastes only the edited text from the terminal paste confirmation (#5100)', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
      // Start one character over the confirmation threshold.
      const prefix = '  echo line\n'.repeat(41) + '\t'
      const text = prefix + 'echo hi\n'
      const input = await page.evaluateHandle(async text => {
        const pane = window.refs.get('term-' + window.store.activeTabId)
        pane.attachAddon.dispose()
        await new Promise(resolve => pane.term.write('\x1b[?2004l\x1b[?1004l', resolve))
        pane.term.focus()
        const sent = []
        pane.term.onData(data => sent.push(data))
        window.pre.readClipboard = () => text
        window.pre.writeClipboard = value => { text = value }
        pane.onContextMenu({ key: 'onPaste' })
        return sent
      }, text)
      const editor = page.locator('textarea.paste-text')
      await expect(editor).toHaveValue(text)
      await editor.focus()
      await editor.evaluate((el, pos) => el.setSelectionRange(pos, pos), prefix.length)
      await page.keyboard.type('echo first')
      await page.keyboard.press('Enter')
      await page.keyboard.type('  ')
      const edited = prefix + 'echo first\n  echo hi\n'
      await expect(editor).toHaveValue(edited)
      expect(await input.evaluate(chunks => chunks.join(''))).toBe('')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(page.locator('.custom-modal-ok-btn')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(editor).toHaveCount(0)
      await expect(page.locator('.session-current .xterm-helper-textarea')).toBeFocused()
      expect(await input.evaluate(chunks => chunks.join(''))).toBe(edited.replace(/\n/g, '\r'))
      expect(await page.evaluate(() => window.pre.readClipboard())).toBe(text)

      // Clearing the editor should not send even empty bracketed-paste markers.
      await page.evaluate(async () => {
        const pane = window.refs.get('term-' + window.store.activeTabId)
        pane.props.config.copyWhenSelect = true
        await new Promise(resolve => pane.term.write('\x1b[?2004h', resolve))
        await pane.onPaste()
      })
      await editor.focus()
      // The native Edit > Select All action bypasses the dialog's key handler.
      const selectedTerminal = await page.evaluate(() => {
        window.store.selectall()
        return window.refs.get('term-' + window.store.activeTabId).term.hasSelection()
      })
      expect(selectedTerminal).toBe(false)
      expect(await page.evaluate(() => window.pre.readClipboard())).toBe(text)
      await page.keyboard.press('Backspace')
      await expect(editor).toHaveValue('')
      await page.locator('.custom-modal-ok-btn').click()
      await expect(editor).toHaveCount(0)
      expect(await input.evaluate(chunks => chunks.join(''))).toBe(edited.replace(/\n/g, '\r'))
    } finally {
      await app.close()
    }
  })

  it('selects only the commit ID next to Chinese text and punctuation (#5014)', async () => {
    const app = await electron.launch(appOptions)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => window.refs?.get('term-' + window.store.activeTabId)?.attachAddon?.hasReceivedInitialData)
      const pane = await page.evaluateHandle(() => window.refs.get('term-' + window.store.activeTabId))
      await pane.evaluate(({ term, attachAddon }) => new Promise(resolve => {
        // Late startup output from the local shell can overwrite the fixture.
        attachAddon.dispose()
        term.write('\x1b[?1049h\x1b[H!8496：be83f11d583（webauth 密码\r\n提交be83f11d583完成\r\n提交a.b完成', resolve)
      }))
      const point = (col, row) => pane.evaluate((p, { col, row }) => {
        const term = p.getVisibleTerminal()
        const rect = term.element.querySelector('.xterm-screen').getBoundingClientRect()
        return {
          clientX: rect.left + rect.width * col / term.cols,
          clientY: rect.top + rect.height * (row + 0.5) / term.rows
        }
      }, { col, row })
      const selection = () => pane.evaluate(p => p.getVisibleTerminal().getSelection())
      const doubleClick = async (col, row) => {
        const { clientX, clientY } = await point(col, row)
        await page.mouse.dblclick(clientX, clientY)
      }
      await doubleClick(17.75, 0)
      expect(await selection()).toBe('be83f11d583')
      await doubleClick(8.5, 1)
      expect(await selection()).toBe('be83f11d583')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a')

      await page.evaluate(() => window.store.setConfig({ terminalWordSeparator: ' ' }))
      await expect.poll(() => pane.evaluate(p => p.term.options.wordSeparator)).toBe(' ')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a.b')
      await pane.evaluate(p => p.setViewPaused(true))
      await expect.poll(() => pane.evaluate(p => p.pausedTerm?.buffer.active.getLine(2)?.translateToString(true))).toBe('提交a.b完成')
      await pane.evaluate((p, touch) => {
        p.handleTap(touch)
        p.handleTap(touch)
      }, await point(4.5, 2))
      expect(await selection()).toBe('a.b')
      await page.evaluate(() => window.store.setConfig({ terminalWordSeparator: ' .' }))
      await expect.poll(() => pane.evaluate(p => p.pausedTerm.options.wordSeparator)).toBe(' .')
      await doubleClick(4.5, 2)
      expect(await selection()).toBe('a')
    } finally {
      await app.close()
    }
  })

  it('should open window and local terminal ls/dir command works', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    const cmd = isWin
      ? 'dir'
      : 'ls'
    await delay(13500)
    await basicTerminalTest(client, cmd)
    await electronApp.close().catch(console.log)
  })
})
