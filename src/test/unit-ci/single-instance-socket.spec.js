/**
 * The single-instance socket carries the whole parsed command line, including
 * --password / --passphrase / --private-key-path, and a second launch sends it
 * before the native lock is taken. In a shared /tmp any local account could
 * pre-create that socket and read those secrets (GHSA-27q5-52mr-9j8c), so the
 * path must live in a directory no other user can enter.
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { once, EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')

const isWin = process.platform === 'win32'

// The socket path is resolved when it is used, not at require time, so the
// mocked app and XDG_RUNTIME_DIR must stay in place for the whole test.
function load (t, paths, runtimeDir) {
  const dialog = { showMessageBox: t.mock.fn(async () => ({ response: 1 })) }
  const app = Object.assign(new EventEmitter(), {
    whenReady: async () => {},
    relaunch: t.mock.fn(),
    getName: () => 'electerm-test',
    getPath: key => paths[key],
    setPath: (key, value) => { paths[key] = value },
    requestSingleInstanceLock: () => true
  })
  const original = Module._load
  Module._load = function (name, ...args) {
    if (name === 'electron') return { app, dialog }
    if (name === '../common/app-props') return { appPath: paths.appData }
    return original.call(this, name, ...args)
  }
  const previous = process.env.XDG_RUNTIME_DIR
  const setRuntime = value => {
    if (value === undefined) {
      delete process.env.XDG_RUNTIME_DIR
    } else {
      process.env.XDG_RUNTIME_DIR = value
    }
  }
  setRuntime(runtimeDir)
  const previousData = process.env.DATA_PATH
  delete process.env.DATA_PATH
  t.after(() => {
    Module._load = original
    setRuntime(previous)
    if (previousData === undefined) {
      delete process.env.DATA_PATH
    } else {
      process.env.DATA_PATH = previousData
    }
    delete require.cache[require.resolve('../../app/lib/single-instance')]
  })
  delete require.cache[require.resolve('../../app/lib/single-instance')]
  return { app, dialog, single: require('../../app/lib/single-instance') }
}

function fixture (t) {
  // macOS TMPDIR can already consume most of the Unix socket path limit.
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(isWin ? os.tmpdir() : '/tmp', 'et-sock-')))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const paths = {
    temp: path.join(base, 'shared-tmp'),
    appData: base,
    userData: path.join(base, 'electerm')
  }
  fs.mkdirSync(paths.temp, { recursive: true })
  fs.mkdirSync(paths.userData, { recursive: true, mode: 0o700 })
  return { base, paths }
}

function instanceName (profile) {
  const root = fs.realpathSync.native(profile)
  return 'electerm-test-' + createHash('sha256').update(root).digest('hex').slice(0, 12)
}

test('the instance socket is never placed in the shared temp directory', { skip: isWin }, async t => {
  const { paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  const server = single.startSocketServer(() => {})
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  const sock = path.join(paths.userData, 'run', instanceName(paths.userData) + '-instance.sock')
  assert.equal(server.address(), sock)
  assert.equal(sock.startsWith(paths.temp + path.sep), false)
  assert.equal(fs.existsSync(path.join(paths.temp, path.basename(sock))), false)
})

test('XDG_RUNTIME_DIR is preferred over userData when present', { skip: isWin }, async t => {
  const { base, paths } = fixture(t)
  const runtime = path.join(base, 'runtime')
  fs.mkdirSync(runtime, { recursive: true, mode: 0o700 })
  const { app, single } = load(t, paths, runtime)
  const server = single.startSocketServer(() => {})
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  assert.equal(
    server.address(),
    path.join(runtime, 'run', instanceName(paths.userData) + '-instance.sock')
  )
})

test('an unusable runtime directory falls back to userData for both launches', { skip: isWin }, async t => {
  const { base, paths } = fixture(t)
  const runtime = path.join(base, 'runtime')
  fs.writeFileSync(runtime, '')
  fs.rmdirSync(paths.userData)
  const { app, single } = load(t, paths, runtime)
  const messages = []
  const server = single.startSocketServer(data => messages.push(data))
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  assert.equal(server.address(), path.join(paths.userData, 'run', instanceName(paths.userData) + '-instance.sock'))
  assert.equal(await single.sendToFirstInstance({ hello: true }), true)
  assert.deepEqual(messages, [{ hello: true }])
})

test('without a private socket directory the native lock still works', { skip: isWin }, async t => {
  const { paths } = fixture(t)
  const dir = path.join(paths.userData, 'run')
  fs.mkdirSync(dir)
  fs.chmodSync(dir, 0o755)
  const { app, single } = load(t, paths, undefined)
  t.after(() => app.emit('will-quit'))
  assert.equal(await single.handleSingleInstance({}), true)
  assert.deepEqual(fs.readdirSync(dir), [])
  const state = require('../../app/lib/glob-state')
  const messages = []
  const previous = state.get('win')
  t.after(() => state.set('win', previous))
  state.set('win', {
    isMinimized: () => false,
    focus: () => {},
    webContents: { send: (...args) => messages.push(args) }
  })
  app.requestSingleInstanceLock = data => {
    single.forwardSecondInstance(data.progs)
    return false
  }
  const progs = { argv: ['user@example.org'], options: {} }
  assert.equal(await single.handleSingleInstance(progs), false)
  assert.equal(await single.handleSingleInstance({ options: { mcp: true } }), false)
  assert.deepEqual(messages, [['add-tab-from-command-line', progs]])
})

test('the socket directory is 0700 and the socket 0600', { skip: isWin }, async t => {
  const { paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  const server = single.startSocketServer(() => {})
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  const sock = server.address()
  const modeOf = p => fs.statSync(p).mode & 0o777
  assert.equal(modeOf(path.dirname(sock)), 0o700)
  assert.equal(modeOf(sock), 0o600)
})

test('win32 keeps using a named pipe, not a filesystem socket', { skip: !isWin }, async t => {
  const { paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  const server = single.startSocketServer(() => {})
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  assert.equal(server.address(), '\\\\.\\pipe\\' + instanceName(paths.userData) + '-instance-lock')
})

test('a stale socket from a previous run does not stop the server', { skip: isWin }, async t => {
  const { paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  const dir = path.join(paths.userData, 'run')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const sock = path.join(dir, instanceName(paths.userData) + '-instance.sock')
  fs.writeFileSync(sock, '')
  const server = single.startSocketServer(() => {})
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  assert.equal(server.address(), sock)
})

test('distinct default profiles route separately in a shared runtime directory', async t => {
  const { base, paths } = fixture(t)
  const { app, single } = load(t, paths, base)
  t.after(() => app.emit('will-quit'))
  const first = paths.userData
  const received = [[], []]
  const start = async index => {
    process.env.DATA_PATH = paths.userData
    assert.equal(await single.sendToFirstInstance({ to: index }), false)
    const server = single.startSocketServer(data => received[index].push(data))
    await once(server, 'listening')
  }
  await start(0)
  paths.appData = path.join(base, 'other-config')
  paths.userData = path.join(paths.appData, 'electerm')
  fs.mkdirSync(paths.userData, { recursive: true, mode: 0o700 })
  await start(1)
  assert.equal(await single.sendToFirstInstance({ to: 1 }), true)
  // An explicit path from the other configuration still names the first root.
  process.env.DATA_PATH = first
  assert.equal(await single.sendToFirstInstance({ to: 0 }), true)
  assert.deepEqual(received, [[{ to: 0 }], [{ to: 1 }]])
})

test('launches reach only the instance that uses the same DATA_PATH', async t => {
  const { base, paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  t.after(() => app.emit('will-quit'))
  const work = path.join(base, 'work')
  const personal = path.join(base, 'personal')
  const received = { default: [], work: [], personal: [] }
  const start = async (name, dataPath) => {
    if (dataPath) process.env.DATA_PATH = dataPath
    assert.equal(await single.sendToFirstInstance({ to: name }), false)
    const server = single.startSocketServer(data => received[name].push(data))
    await once(server, 'listening')
    return server.address()
  }
  const addresses = [
    await start('default'),
    await start('work', work),
    await start('personal', personal)
  ]
  assert.equal(new Set(addresses).size, 3)

  process.env.DATA_PATH = work + path.sep
  assert.equal(await single.sendToFirstInstance({ to: 'work' }), true)
  process.env.DATA_PATH = path.relative(process.cwd(), personal)
  assert.equal(await single.sendToFirstInstance({ to: 'personal' }), true)
  delete process.env.DATA_PATH
  assert.equal(await single.sendToFirstInstance({ to: 'default' }), true)
  assert.deepEqual(received, {
    default: [{ to: 'default' }],
    work: [{ to: 'work' }],
    personal: [{ to: 'personal' }]
  })
})

test('the native lock follows the database even when Chromium uses a shared directory', async t => {
  const { base, paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  const original = paths.userData
  const locked = []
  const sessions = []
  app.requestSingleInstanceLock = () => {
    locked.push(app.getPath('userData'))
    return false
  }
  for (const name of ['one', 'two']) {
    process.env.DATA_PATH = path.join(base, name)
    assert.equal(await single.handleSingleInstance({}), false)
    assert.equal(paths.userData, original)
    sessions.push(paths.sessionData)
    assert.equal(locked.at(-1), fs.realpathSync.native(process.env.DATA_PATH))
  }
  assert.notEqual(locked[0], locked[1])
  assert.notEqual(sessions[0], sessions[1])
  app.getName = () => 'different-display-name'
  await single.handleSingleInstance({})
  assert.equal(paths.sessionData, sessions[1])
})

test('only the confirmed custom profile can reuse unclaimed legacy browser storage', async t => {
  const { base, paths } = fixture(t)
  const { app, dialog, single } = load(t, paths)
  fs.mkdirSync(path.join(paths.userData, 'Local Storage'))
  const profile = path.join(base, 'portable')
  const other = path.join(base, 'other')
  for (const root of [profile, other]) fs.mkdirSync(path.join(root, 'users'), { recursive: true })
  process.env.DATA_PATH = profile
  assert.equal(await single.handleSingleInstance({}), false)
  assert.equal(app.relaunch.mock.callCount(), 1)
  assert.equal(dialog.showMessageBox.mock.callCount(), 1)
  assert.equal(dialog.showMessageBox.mock.calls[0].arguments[0].defaultId, 0)
  app.requestSingleInstanceLock = () => false
  const session = async root => {
    paths.sessionData = paths.userData
    process.env.DATA_PATH = root
    await single.handleSingleInstance({})
    return paths.sessionData
  }
  assert.equal(await session(profile), paths.userData)
  assert.notEqual(await session(other), paths.userData)
  assert.notEqual(await session(paths.userData), paths.userData)
})

test('storage migration hands off pending launches once to the restarted profile', async t => {
  const { base, paths } = fixture(t)
  const { app, dialog, single } = load(t, paths)
  const manager = require('../../app/lib/window-manager')
  process.env.DATA_PATH = path.join(base, 'portable')
  fs.mkdirSync(path.join(paths.userData, 'Local Storage'))
  fs.mkdirSync(path.join(process.env.DATA_PATH, 'users'), { recursive: true })
  const key = 'ELECTERM_PENDING_LAUNCHES'
  t.after(() => {
    delete process.env[key]
    app.emit('will-quit')
    manager.takeStartupLaunches()
  })
  const requested = { options: { newWindow: true }, argv: ['user@second.example'], cwd: base }
  const commands = []
  dialog.showMessageBox.mock.mockImplementation(async () => {
    commands.push(requested)
    manager.sendLaunch('open-tab', { host: 'link.example' })
    return { response: 1 }
  })
  let inherited
  app.relaunch.mock.mockImplementation(() => { inherited = process.env[key] })
  assert.equal(await single.handleSingleInstance({}, undefined, commands), false)
  assert.ok(inherited)
  assert.equal(process.env[key], undefined)
  assert.deepEqual(manager.takeStartupLaunches(), [])
  process.env[key] = inherited
  paths.sessionData = paths.userData
  const pending = []
  assert.equal(await single.handleSingleInstance({}, undefined, pending), true)
  assert.equal(process.env[key], undefined)
  assert.deepEqual(pending, [requested])
  assert.deepEqual(manager.takeStartupLaunches(), [{ channel: 'open-tab', data: { host: 'link.example' } }])
})

test('an MCP launch leaves the legacy storage choice for the next interactive launch', async t => {
  const { base, paths } = fixture(t)
  const { app, dialog, single } = load(t, paths)
  process.env.DATA_PATH = path.join(base, 'portable')
  fs.mkdirSync(path.join(paths.userData, 'Local Storage'))
  fs.mkdirSync(path.join(process.env.DATA_PATH, 'users'), { recursive: true })
  t.after(() => app.emit('will-quit'))
  assert.equal(await single.handleSingleInstance({ options: { mcp: true } }), true)
  assert.equal(dialog.showMessageBox.mock.callCount(), 0)
  assert.notEqual(paths.sessionData, paths.userData)
  app.emit('will-quit')
  paths.sessionData = paths.userData
  assert.equal(await single.handleSingleInstance({}), false)
  assert.equal(dialog.showMessageBox.mock.callCount(), 1)
  assert.equal(app.relaunch.mock.callCount(), 1)
})

test('only a primary launch can decline migration and the choice persists', async t => {
  const { base, paths } = fixture(t)
  const { app, dialog, single } = load(t, paths)
  process.env.DATA_PATH = path.join(base, 'portable')
  fs.mkdirSync(path.join(paths.userData, 'Local Storage'))
  fs.mkdirSync(path.join(process.env.DATA_PATH, 'users'), { recursive: true })
  t.after(() => app.emit('will-quit'))
  app.requestSingleInstanceLock = () => false
  assert.equal(await single.handleSingleInstance({}), false)
  assert.equal(dialog.showMessageBox.mock.callCount(), 0)
  app.requestSingleInstanceLock = () => true
  dialog.showMessageBox.mock.mockImplementation(async () => ({ response: 0 }))
  assert.equal(await single.handleSingleInstance({}), true)
  assert.equal(dialog.showMessageBox.mock.callCount(), 1)
  app.emit('will-quit')
  paths.sessionData = paths.userData
  assert.equal(await single.handleSingleInstance({}), true)
  assert.equal(dialog.showMessageBox.mock.callCount(), 1)
  assert.notEqual(paths.sessionData, paths.userData)
})

test('an existing default installation keeps its storage when a custom profile launches first', async t => {
  const { base, paths } = fixture(t)
  const { app, single, dialog } = load(t, paths)
  process.env.DATA_PATH = path.join(base, 'portable')
  for (const dir of [path.join(paths.userData, 'Local Storage'), path.join(paths.userData, 'users'),
    path.join(process.env.DATA_PATH, 'users')]) fs.mkdirSync(dir, { recursive: true })
  t.after(() => app.emit('will-quit'))
  assert.equal(await single.handleSingleInstance({}), true)
  assert.equal(dialog.showMessageBox.mock.callCount(), 0)
  assert.notEqual(paths.sessionData, paths.userData)
  paths.sessionData = paths.userData
  delete process.env.DATA_PATH
  app.requestSingleInstanceLock = () => false
  await single.handleSingleInstance({})
  assert.equal(paths.sessionData, paths.userData)
})

test('launches stay queued while the destination loads or awaits login', t => {
  const { paths } = fixture(t)
  const { single } = load(t, paths)
  const globalState = require('../../app/lib/glob-state')
  const { registerWindow, removeWindow, getWindowState } = require('../../app/lib/window-manager')
  const sent = []
  const win = registerWindow({
    id: 1,
    isMinimized: () => false,
    focus: () => {},
    webContents: { send: (_, data) => sent.push(data) }
  })
  const previous = globalState.get('desktopDocuments')
  t.after(() => {
    globalState.set('desktopDocuments', previous)
    removeWindow(win)
  })
  const state = getWindowState(win)
  globalState.set('desktopDocuments', { isAuthorized: id => id === 'authorized' })
  single.forwardSecondInstance({ argv: ['first'] })
  state.readyDocument = 'revoked'
  single.forwardSecondInstance({ argv: ['second'] })
  assert.deepEqual(sent, [])
  assert.deepEqual(state.pendingLaunches, ['first', 'second'].map(arg =>
    ({ channel: 'add-tab-from-command-line', data: { argv: [arg] } })))
  state.readyDocument = 'authorized'
  single.forwardSecondInstance({ argv: ['third'] })
  assert.deepEqual(sent, [{ argv: ['third'] }])
})

test('OS links and files wait for login in the window that received them', t => {
  const { paths } = fixture(t)
  const { app } = load(t, paths)
  const original = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === '../common/runtime-constants') return { isMac: true }
    if (name === '../common/log') return { info () {} }
    return original.call(this, name, ...args)
  })
  require('../../app/lib/deep-link').setupDeepLinkHandlers()
  require('../../app/lib/vv-file-open').setupVvFileHandlers()
  const { registerWindow, removeWindow, getWindowState } = require('../../app/lib/window-manager')
  const sent = []
  const win = id => registerWindow({
    id, isMinimized: () => false, focus () {}, webContents: { send: (...args) => sent.push(args) }
  })
  const event = { preventDefault () {} }
  app.emit('open-url', event, 'ssh://one.example')
  app.emit('open-file', event, 'one.vv')
  const first = win(1)
  const second = win(2)
  t.after(() => {
    removeWindow(second)
    removeWindow(first)
  })
  app.emit('open-url', event, 'ssh://two.example')
  assert.deepEqual(sent, [])
  const queued = target => getWindowState(target).pendingLaunches.map(({ channel, data }) =>
    [channel, data.host || data.vvFile])
  assert.deepEqual(queued(first), [['open-tab', 'one.example'], ['add-tab-from-command-line', 'one.vv']])
  assert.deepEqual(queued(second), [['open-tab', 'two.example']])
})

test('a directory alias still hands off to the owner of the same profile', async t => {
  const { base, paths } = fixture(t)
  const { app, single } = load(t, paths, undefined)
  t.after(() => app.emit('will-quit'))
  const work = path.join(base, 'work')
  const alias = path.join(base, 'alias')
  fs.mkdirSync(work, { mode: 0o700 })
  fs.symlinkSync(work, alias, isWin ? 'junction' : 'dir')
  process.env.DATA_PATH = work
  const received = []
  const server = single.startSocketServer(data => received.push(data))
  await once(server, 'listening')
  process.env.DATA_PATH = alias
  const launch = { options: { newWindow: true } }
  assert.equal(await single.handleSingleInstance(launch), false)
  assert.deepEqual(received, [launch])
})
