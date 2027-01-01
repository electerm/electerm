const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')

afterEach(() => { delete global.window })

test('dialogs use the current host and preserve web uploads and save cancellation', async t => {
  const dialogs = await import('../../client/services/dialogs.ts')
  global.window = {}
  assert.equal(dialogs.hasOpenDialog(), false)
  const upload = Promise.resolve({ fileName: 'keys.txt', fileContent: '' })
  const options = { properties: ['openFile'] }
  window.api = { openDialog: t.mock.fn(() => upload) }
  assert.equal(dialogs.hasOpenDialog(), true)
  assert.equal(dialogs.openDialog(options), upload)
  const [call] = window.api.openDialog.mock.calls
  assert.equal(call.this, window.api)
  assert.deepEqual(call.arguments, [options])

  const cancelled = { canceled: true, filePath: '' }
  window.api = { saveDialog: t.mock.fn(async () => cancelled) }
  assert.equal(dialogs.hasOpenDialog(), false)
  assert.equal(await dialogs.saveDialog({ defaultPath: 'session.log' }), cancelled)
  assert.equal(window.api.saveDialog.mock.calls[0].this, window.api)
  assert.deepEqual(window.api.saveDialog.mock.calls[0].arguments, [{ defaultPath: 'session.log' }])
})

test('window state and zoom stay synchronous, focus remains optional', async t => {
  const appWindow = await import('../../client/services/window.ts')
  global.window = {}
  assert.equal(appWindow.focusWindow(), undefined)
  window.pre = {
    runSync: t.mock.fn(name => name === 'isMaximized'),
    getZoomFactor () { return this.zoom },
    setZoomFactor (value) { this.zoom = value }
  }
  assert.equal(appWindow.focusWindow(), undefined)
  assert.equal(appWindow.isMaximized(), true)
  assert.equal(appWindow.isSystemTitleBar(), false)
  assert.equal(appWindow.isSecondInstance(), false)
  assert.deepEqual(window.pre.runSync.mock.calls.map(c => c.arguments), [['isMaximized'], ['isSystemTitleBar'], ['isSecondInstance']])
  appWindow.setZoomFactor(1.25)
  assert.equal(appWindow.getZoomFactor(), 1.25)
})

test('window actions keep their arguments and exit confirmation uses the original listener', async t => {
  const appWindow = await import('../../client/services/window.ts')
  const screen = Promise.resolve({ width: 800, height: 600 })
  const runGlobalAsync = t.mock.fn(() => screen)
  const ipcOnEvent = t.mock.fn()
  global.window = { pre: { runGlobalAsync, ipcOnEvent } }
  const confirm = (event, action) => appWindow.confirmExit(action)
  appWindow.onConfirmExit(confirm)
  const [name, listener] = ipcOnEvent.mock.calls[0].arguments
  assert.equal(name, 'confirm-exit')
  assert.equal(listener, confirm)
  assert.equal(appWindow.getScreenSize(), screen)
  appWindow.setWindowSize(await screen)
  appWindow.setBackgroundColor(null)
  appWindow.focusWindow()
  appWindow.requestExit()
  appWindow.cancelExit()
  listener({}, 'quit')
  appWindow.restart()
  assert.deepEqual(runGlobalAsync.mock.calls.map(c => c.arguments), [
    ['getScreenSize'], ['setWindowSize', await screen], ['setBackgroundColor', null],
    ['focusWindow'], ['closeApp', 'exit'], ['setCloseAction', 'closeApp'], ['quit'], ['restart', 'restart']
  ])
  assert.ok(runGlobalAsync.mock.calls.every(c => c.this === window.pre))
})

test('Remote Desktop keeps host commands separate from peer IDs and returns the unsubscribe function', async t => {
  const remote = await import('../../client/services/remote-desktop.ts')
  const unsubscribe = t.mock.fn()
  const onRemoteDesktop = t.mock.fn(() => unsubscribe)
  const runGlobalAsync = t.mock.fn(async () => {})
  global.window = { api: { onRemoteDesktop }, pre: { runGlobalAsync } }
  const listener = t.mock.fn()
  assert.equal(remote.onRemoteDesktop(listener), unsubscribe)
  assert.deepEqual(onRemoteDesktop.mock.calls[0].arguments, [listener])
  assert.equal(onRemoteDesktop.mock.calls[0].this, window.api)

  const first = remote.peer('first')
  const second = remote.peer('second')
  const { offer } = second
  remote.hostState()
  remote.savePreferences({ autoStart: false })
  remote.temporaryPassword(false)
  first.active()
  offer('sdp')
  first.stop({ retry: true })
  remote.cancelRetry('first')
  assert.deepEqual(runGlobalAsync.mock.calls.map(c => c.arguments), [
    ['remoteDesktop', 'hostState'],
    ['remoteDesktop', 'savePreferences', null, { autoStart: false }],
    ['remoteDesktop', 'temporaryPassword', null, false],
    ['remoteDesktop', 'active', 'first', undefined],
    ['remoteDesktop', 'offer', 'second', 'sdp'],
    ['remoteDesktop', 'stop', 'first', { retry: true }],
    ['remoteDesktop', 'stop', 'first']
  ])
  assert.ok(runGlobalAsync.mock.calls.every(c => c.this === window.pre))
})
