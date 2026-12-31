/**
 * The .vv path a WINDOWS user takes: double-clicking console.vv while
 * electerm is already running.
 *
 * Windows has no 'open-file' event. The file association starts a second
 * process whose argv carries the path, and that process forwards it to the
 * running one. Which mechanism carries it depends on which single-instance
 * path won:
 *
 *   - socket based (src/app/lib/single-instance.js)
 *   - Electron's own 'second-instance' event (src/app/lib/create-app.js)
 *
 * Both must forward the file. The second one used to only restore/focus the
 * window, so the .vv was silently dropped and the user saw the app come to
 * the front and do nothing -- reported as ".vv does not work" on Win11.
 *
 * These tests pin the argv handling itself plus the dispatch decision, so a
 * refactor of either branch cannot quietly drop the file again.
 */
const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../../..')

function getVvFile () {
  return require(path.join(ROOT, 'src/app/common/vv-file.js'))
}

describe('second instance .vv dispatch', () => {
  it('finds the .vv in a Windows second-instance command line', () => {
    const { findVvFile } = getVvFile()
    // what electron hands to 'second-instance': argv of the NEW process
    assert.strictEqual(
      findVvFile(['C:\\Program Files\\electerm\\electerm.exe', 'C:\\tmp\\console.vv']),
      path.resolve('C:\\tmp\\console.vv')
    )
  })

  it('still returns null when the second instance carries no .vv', () => {
    const { findVvFile } = getVvFile()
    // an ordinary `electerm user@host` second instance must not be hijacked
    assert.strictEqual(findVvFile(['electerm.exe', 'root@example.com']), null)
  })

  function mockStartup (t, createWindow) {
    const { EventEmitter } = require('node:events')
    const Module = require('node:module')
    const noop = () => {}
    const app = Object.assign(new EventEmitter(), {
      setName: noop,
      whenReady: () => Promise.resolve()
    })
    const opened = []
    const forwarded = []
    const windows = []
    const rememberOpenWindows = t.mock.fn()
    const mocks = {
      electron: { app },
      '../common/runtime-constants': { packInfo: { name: 'electerm' } },
      '../common/app-props': { isTest: true, packInfo: { version: '1' } },
      '../server/child-process': { loadSystemCAs: noop },
      './create-window': { createWindow: createWindow || (async (_, opts) => windows.push(opts)) },
      './window-control': { waitForWindowWrites: noop, rememberOpenWindows },
      './on-close': { beforeQuit: noop },
      './get-config': { getDbConfig: () => ({}) },
      './glob-state': { set: noop, get: () => ({ allowMultiInstance: true }) },
      './deep-link': { setupDeepLinkHandlers: noop },
      './vv-file-open': { setupVvFileHandlers: noop, openVvFileFromOs: file => opened.push(file) },
      './single-instance': { handleSingleInstance: () => true, forwardSecondInstance: data => forwarded.push(data) },
      './crash-reporter': { setupCrashReporter: noop, setupCommandLineSwitches: noop },
      '../widgets/protocol': { registerWidgetScheme: noop, initWidgetProtocol: noop }
    }
    const load = Module._load
    t.mock.method(Module, '_load', function (id, ...args) {
      return mocks[id] || load.call(this, id, ...args)
    })
    const entry = require.resolve('../../app/lib/create-app')
    t.after(() => { delete require.cache[entry] })
    return { app, opened, forwarded, windows, rememberOpenWindows, createApp: require(entry).createApp }
  }

  it('propagates first-window failures to the application startup error handler', async t => {
    const { createApp } = mockStartup(t, () => { throw new Error('window creation failed') })
    await assert.rejects(createApp(), /window creation failed/)
  })

  it('dispatches parsed and legacy second-instance events with the sender cwd', async t => {
    const { app, opened, forwarded, windows, rememberOpenWindows, createApp } = mockStartup(t)
    await createApp()
    const cwd = path.resolve('second-launch')
    const emit = (argv, data) => app.emit('second-instance', {}, ['electerm', ...argv], cwd, data)
    emit(['--new-window', 'user@new.example'])
    assert.deepEqual(windows, [{ slot: 0 }, {
      launch: { cwd, options: { newWindow: true }, argv: ['user@new.example'], vvFile: null }
    }])
    const progs = { argv: ['user@example.org'], options: { title: 'label.vv' }, vvFile: null }
    emit(['--title', 'label.vv', 'user@example.org'], { progs })
    emit(['console.vv'], { progs: { vvFile: path.join(cwd, 'parsed.vv') } })
    emit(['console.vv'])
    emit(['--title=label.vv', 'user@example.org'])
    emit(['ssh://user@example.org'])
    emit(['--mcp'])
    assert.equal(windows.length, 2, 'the old multi-instance preference must not open extra windows')
    // The restore preference can be queued behind another profile write
    // when the user quits. Capture both windows before they are destroyed.
    app.emit('before-quit', { defaultPrevented: true })
    assert.equal(rememberOpenWindows.mock.callCount(), 0)
    app.emit('before-quit', { defaultPrevented: false })
    assert.equal(rememberOpenWindows.mock.callCount(), 1)
    assert.deepEqual(opened, [path.join(cwd, 'parsed.vv'), path.join(cwd, 'console.vv')])
    assert.deepEqual(forwarded, [{ ...progs, cwd }, { ...progs, cwd }, { cwd, argv: ['ssh://user@example.org'], options: {}, vvFile: null }])

    const options = { batchOp: 'batch.json', privateKeyPath: 'keys/id', initFolder: 'work' }
    emit([], { progs: { options } })
    emit(['--batch-op', 'batch.json', '-i', 'keys/id', '--init-folder', 'work'])
    const prev = global.window
    global.window = { et: {}, pre: { isWin: process.platform === 'win32', resolve: path.resolve } }
    t.after(() => { global.window = prev })
    const { cliSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
    const { resolveLaunchFile } = await import('../../client/common/resolve.js')
    const { parseQuickConnect } = await import('../../client/common/parse-quick-connect.js')
    const files = ({ options, cwd }) => ({
      batchOp: resolveLaunchFile(options.batchOp, cwd),
      privateKeyPath: cliSshAuthFields({}, options.privateKeyPath, cwd).privateKeyPath,
      initFolder: options.initFolder
    })
    const resolved = {
      batchOp: path.join(cwd, 'batch.json'),
      privateKeyPath: path.join(cwd, 'keys/id'),
      initFolder: 'work'
    }
    assert.deepEqual(files(forwarded[3]), resolved)
    assert.deepEqual(files(forwarded[4]), resolved)
    const jump = { identityFiles: ['jump'], privateKeyPath: 'jump', certificatePath: 'jump-cert.pub' }
    const paired = { identityFiles: ['id'], privateKeyPath: 'id', certificatePath: 'id-cert.pub', connectionHoppings: [jump] }
    const url = 'ssh://alice@host.example?opts=' + encodeURIComponent(JSON.stringify(paired))
    emit(['--private-key-path=id', '--opts=' + JSON.stringify(paired), 'user@example.org'])
    emit(['--private-key-path=id', url])
    emit(['--opts=' + JSON.stringify(paired), 'user@example.org'])
    emit([url])
    for (const launch of forwarded.slice(-4)) {
      const tab = launch.options.opts ? JSON.parse(launch.options.opts) : parseQuickConnect(launch.argv[0])
      const merged = cliSshAuthFields(tab, launch.options.privateKeyPath, launch.cwd)
      assert.equal(merged.privateKeyPath, path.join(cwd, 'id'))
      assert.equal(merged.certificatePath, path.join(cwd, 'id-cert.pub'))
      assert.deepEqual(merged.identityFiles, [path.join(cwd, 'id')])
      assert.deepEqual(merged.connectionHoppings[0], {
        privateKeyPath: path.join(cwd, 'jump'),
        certificatePath: path.join(cwd, 'jump-cert.pub'),
        identityFiles: [path.join(cwd, 'jump')]
      })
      assert.equal(cliSshAuthFields(tab, 'other', cwd).certificatePath, '')
    }
    emit(['-i', '  ~/.ssh/id  '])
    assert.equal(files(forwarded.at(-1)).privateKeyPath, '~/.ssh/id')
    const literal = cliSshAuthFields({ identityFiles: [' key'] }, ' key', cwd)
    assert.equal(literal.privateKeyPath, path.join(cwd, ' key'))
    assert.deepEqual(literal.identityFiles, [literal.privateKeyPath])
    assert.deepEqual(cliSshAuthFields({ identityFiles: [] }, 'none', cwd).identityFiles, ['none'])
    emit(['--title', '--allow-file-access-from-files', 'name.vv', 'user@example.org'])
    emit(['--password', 'user@example.org', 'displaced-value'])
    assert.deepEqual(forwarded.slice(-2), [undefined, undefined])
    assert.equal(opened.length, 2)
    emit(['--title', 'label', '--', 'explicit.vv'])
    assert.equal(opened.at(-1), path.join(cwd, 'explicit.vv'))
    emit(['--allow-file-access-from-files', '--title', 'label', '--', 'chromium.vv'])
    assert.equal(opened.at(-1), path.join(cwd, 'chromium.vv'))
    emit(['--disable-gpu', '--batch-op', 'batch.json'])
    assert.equal(files(forwarded.at(-1)).batchOp, path.join(cwd, 'batch.json'))
    emit(['--password', 'user@example.org', 'displaced-value', '--', 'ignored.vv'])
    assert.equal(opened.length, 4)
    emit(['--title', '--', 'untitled.vv'])
    emit(['first.vv', '--title', 'name'])
    assert.deepEqual(opened.slice(-2), [path.join(cwd, 'untitled.vv'), path.join(cwd, 'first.vv')])
    emit(['-i', '   '])
    assert.equal(files(forwarded.at(-1)).privateKeyPath, '')
    const { createWindowsCdCommand } = await import('../../client/components/terminal/ssh-reload-state.js')
    emit(['--tp', 'local', '--init-folder', '/home/alice'])
    assert.equal(createWindowsCdCommand(forwarded.at(-1).options.initFolder, 'wsl.exe'), "cd -- '/home/alice'")
    if (process.platform !== 'win32') {
      emit(['--batch-op', 'current/../jobs.json'])
      assert.equal(files(forwarded.at(-1)).batchOp, cwd + '/current/../jobs.json')
    } else {
      const args = ['electerm', '-i', '/keys/id', '--batch-op', 'C:\\jobs\\batch.json', '-d', '\\\\host\\share']
      app.emit('second-instance', {}, args, 'D:\\sender')
      assert.deepEqual(files(forwarded.at(-1)), {
        privateKeyPath: 'D:\\keys\\id',
        batchOp: 'C:\\jobs\\batch.json',
        initFolder: '\\\\host\\share'
      })
    }
  })

  it('the socket path and the event path both reach the same entry point', () => {
    const single = fs.readFileSync(
      path.join(ROOT, 'src/app/lib/single-instance.js'),
      'utf8'
    )
    // the socket branch already forwarded this; the event branch must match it
    assert.match(
      single,
      /add-tab-from-command-line/,
      'the socket single-instance path must forward the payload to the renderer'
    )
    const vvOpen = fs.readFileSync(
      path.join(ROOT, 'src/app/lib/vv-file-open.js'),
      'utf8'
    )
    assert.match(
      vvOpen,
      /add-tab-from-command-line/,
      'openVvFileFromOs must use the payload shape the renderer understands'
    )
  })
})
