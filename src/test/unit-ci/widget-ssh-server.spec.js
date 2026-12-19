/**
 * The built-in SSH server shipped test/test credentials with $HOME as its root
 * and handed every authenticated client a shell and arbitrary exec. These tests
 * pin the hardened defaults, make sure saved instances with the old password
 * cannot start after an upgrade, and drive a real client to prove the shell and
 * exec gates are enforced on the wire rather than only in the form.
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Client, Server, utils } = require('@electerm/ssh2')
const { STATUS_CODE } = utils.sftp
const { confine } = require('../../app/widgets/sftp-path')

const { parseQuickConnect } = require('../../app/common/parse-quick-connect')
const { widgetInfo, widgetRun } = require('../../app/widgets/widget-ssh-server')

function defaultOf (name) {
  return widgetInfo.configs.find(config => config.name === name).default
}

function makeWidget (config = {}, ctx = {}) {
  return widgetRun({
    host: '127.0.0.1',
    port: 0,
    directory: os.tmpdir(),
    ...config
  }, { log: () => {}, event: () => {}, ...ctx })
}

// port 0 is what makeWidget asks for, so the real port only exists in the
// reported URL — reading it back also pins that the URL is not left at :0.
function portOf (url) {
  return Number(new URL(url).port)
}

function connect (port, password) {
  const conn = new Client()
  return new Promise((resolve, reject) => {
    conn.once('ready', () => resolve(conn))
    conn.once('error', reject)
    conn.connect({
      host: '127.0.0.1',
      port,
      username: 'test',
      password,
      readyTimeout: 10000
    })
  })
}

function tempShare (prefix) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { base, directory: path.join(base, 'share') }
}

test('defaults are loopback-only, non-home, without a shipped password or command execution', () => {
  assert.equal(defaultOf('host'), '127.0.0.1')
  assert.equal(defaultOf('directory'), path.join(os.homedir(), 'electerm-ssh-share'))
  assert.equal(defaultOf('password'), '')
  assert.equal(defaultOf('enableShell'), false)
  assert.equal(defaultOf('enableExec'), false)
})

test('refuses to start without a password', async () => {
  const widget = makeWidget()
  await assert.rejects(() => widget.start(), /Set an SSH password/)
})

test('refuses the old shipped password even in saved instances', async () => {
  const widget = makeWidget({ password: 'test' })
  await assert.rejects(() => widget.start(), /shipped default SSH password/)
})

test('a generated password works, creates the share dir and stays out of status text', async () => {
  const { base, directory } = tempShare('electerm-ssh-hardened-')
  const password = 'ett_a1b2c3d4e5f6'
  const widget = makeWidget({ directory, password })
  try {
    const result = await widget.start()
    const port = portOf(result.serverInfo.url)
    assert.ok(port > 0)
    assert.ok(fs.statSync(directory).isDirectory())
    assert.equal(result.serverInfo.path, directory)
    const parsed = parseQuickConnect(result.serverInfo.url)
    assert.equal(parsed.username, 'test')
    assert.equal(parsed.password, password)
    assert.equal(parsed.enableSsh, false)
    assert.equal(parsed.enableSftp, true)
    assert.equal(result.msg, `SSH Server is running at ssh://127.0.0.1:${port}`)
    assert.doesNotMatch(result.msg, new RegExp(password))
  } finally {
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('reuses an existing share without trying to create it again', async t => {
  const { base, directory } = tempShare('electerm-ssh-existing-')
  fs.mkdirSync(directory)
  // On Windows recursive mkdir throws EPERM for an existing drive root.
  const mkdir = t.mock.method(fs, 'mkdirSync')
  const widget = makeWidget({ directory, password: 'ett_existing' })
  try {
    const result = await widget.start()
    assert.equal(result.serverInfo.path, directory)
    assert.equal(mkdir.mock.calls.some(call => call.arguments[0] === directory), false)
  } finally {
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('rejects a share path that is a regular file', async () => {
  const { base, directory } = tempShare('electerm-ssh-file-')
  fs.writeFileSync(directory, 'fixture')
  const widget = makeWidget({ directory, password: 'ett_existing' })
  try {
    await assert.rejects(widget.start(), /must be a directory/)
  } finally {
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('escapes credentials and keeps Quick Connect shell support when enabled', async () => {
  const { base, directory } = tempShare('electerm-ssh-escaped-')
  const password = 'ett_p@ss:w/rd'
  const widget = makeWidget({ directory, password, username: 'user name', enableShell: true })
  try {
    const result = await widget.start()
    const port = portOf(result.serverInfo.url)
    assert.equal(
      result.serverInfo.url,
      `ssh://user%20name:ett_p%40ss%3Aw%2Frd@127.0.0.1:${port}?encodedUserInfo=1`
    )
    assert.doesNotMatch(result.msg, /ett_/)
    const parsed = parseQuickConnect(result.serverInfo.url)
    assert.equal(parsed.username, 'user name')
    assert.equal(parsed.password, password)
    assert.equal(parsed.enableSsh, true)
  } finally {
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('keeps encoded user info and SFTP mode on legacy Electron builds', async t => {
  // Electron 22 uses Node 16, where URLSearchParams has no size property.
  if ('size' in URLSearchParams.prototype) {
    t.mock.getter(URLSearchParams.prototype, 'size', () => undefined)
  }
  const widget = makeWidget({ username: 'user name', password: 'ett_legacy' })
  try {
    const { serverInfo } = await widget.start()
    const parsed = parseQuickConnect(serverInfo.url)
    assert.equal(parsed.username, 'user name')
    assert.equal(parsed.enableSsh, false)
    assert.equal(parsed.enableSftp, true)
  } finally {
    await widget.stop()
  }
})

test('preserves the interface name when binding a scoped IPv6 address', async t => {
  const host = 'fe80::1234%DevLAN'
  // Capture the bind without requiring this interface on the test machine.
  const listen = t.mock.method(Server.prototype, 'listen', () => {
    throw new Error('mock bind')
  })
  const widget = makeWidget({ host, password: 'ett_scoped' })
  await assert.rejects(widget.start(), /mock bind/)
  assert.equal(listen.mock.calls[0].arguments[1], host)
})

test('warns when the root is the whole home directory', async () => {
  const warnings = []
  const widget = makeWidget(
    { directory: os.homedir(), password: 'ett_home123456' },
    { log: (level, msg) => { if (level === 'warn') warnings.push(msg) } }
  )
  try {
    await widget.start()
    assert.ok(warnings.some(msg => /whole home directory/.test(msg)))
  } finally {
    await widget.stop()
  }
})

test('rejects a wrong password over a real connection', async () => {
  const { base, directory } = tempShare('electerm-ssh-auth-')
  const widget = makeWidget({ directory, password: 'ett_right123456' })
  try {
    const result = await widget.start()
    await assert.rejects(
      () => connect(portOf(result.serverInfo.url), 'ett_wrong123456'),
      /All configured authentication methods failed/
    )
  } finally {
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('refuses a shell and exec by default', async () => {
  const { base, directory } = tempShare('electerm-ssh-gated-')
  const password = 'ett_gated123456'
  const widget = makeWidget({ directory, password })
  let conn
  try {
    const result = await widget.start()
    conn = await connect(portOf(result.serverInfo.url), password)
    // shell(false) skips the pty request so the gate is what answers
    const shellErr = await new Promise(resolve => conn.shell(false, err => resolve(err)))
    assert.match(shellErr.message, /Unable to open shell/)
    const execErr = await new Promise(resolve => conn.exec('echo should-not-run', err => resolve(err)))
    assert.ok(execErr instanceof Error)
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('runs exec once explicitly enabled, in the configured directory', async () => {
  const { base, directory } = tempShare('electerm-ssh-exec-')
  const password = 'ett_exec123456'
  const widget = makeWidget({ directory, password, enableExec: true })
  let conn
  try {
    const result = await widget.start()
    fs.writeFileSync(path.join(directory, 'fixture.txt'), 'electerm-exec-ok')
    conn = await connect(portOf(result.serverInfo.url), password)
    const stdout = await new Promise((resolve, reject) => {
      const read = process.platform === 'win32' ? 'type' : 'cat'
      conn.exec(`${read} fixture.txt`, (err, stream) => {
        if (err) return reject(err)
        let out = ''
        stream.on('data', chunk => { out += chunk })
        stream.on('close', () => resolve(out))
      })
    })
    assert.equal(stdout, 'electerm-exec-ok')
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('still serves SFTP with shell and exec disabled', async () => {
  const { base, directory } = tempShare('electerm-ssh-sftp-')
  const password = 'ett_sftp123456'
  const widget = makeWidget({ directory, password })
  let conn
  try {
    const result = await widget.start()
    fs.writeFileSync(path.join(directory, 'hello.txt'), 'sftp-ok')
    const parsed = parseQuickConnect(result.serverInfo.url)
    conn = await connect(parsed.port, parsed.password)
    const body = await new Promise((resolve, reject) => {
      conn.sftp((err, sftp) => {
        if (err) return reject(err)
        sftp.readFile('hello.txt', 'utf8', (readErr, data) => {
          if (readErr) return reject(readErr)
          resolve(data)
        })
      })
    })
    assert.equal(body, 'sftp-ok')
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// Every refused path must come back as an SFTP status. confine() throws, and
// these handlers run inside ssh2's emit, so before the guard a rejected path
// left the client waiting forever instead of getting an error.
function sftpCall (fn, ...args) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no SFTP reply within 5s')), 5000)
    fn(...args, (err, data) => {
      clearTimeout(timer)
      if (err) return reject(err)
      resolve(data)
    })
  })
}

test('SFTP accepts children of a filesystem root', () => {
  const dir = fs.realpathSync(os.tmpdir())
  const root = path.parse(dir).root
  assert.equal(confine(root, path.relative(root, dir)), dir)
})

test('SFTP follows nested links before parent segments in the share target', { skip: process.platform === 'win32' }, async () => {
  const { base, directory } = tempShare('electerm-ssh-links-')
  const releases = path.join(base, 'releases')
  const widget = makeWidget({ directory, password: 'ett_links12345' })
  let conn
  try {
    fs.mkdirSync(path.join(releases, 'v1'), { recursive: true })
    fs.symlinkSync('releases/v1', path.join(base, 'current'))
    fs.symlinkSync('current/..', directory)
    fs.writeFileSync(path.join(releases, 'version'), 'expected')
    fs.symlinkSync('../current/../version', path.join(releases, 'latest'))
    const { serverInfo } = await widget.start()
    const parsed = parseQuickConnect(serverInfo.url)
    conn = await connect(parsed.port, parsed.password)
    const sftp = await sftpCall(conn.sftp.bind(conn))
    for (const file of ['version', 'latest']) {
      assert.equal(await sftpCall(sftp.readFile.bind(sftp), file, 'utf8'), 'expected')
    }
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('SFTP stays inside the share for traversal, backslash paths and symlinks out', async () => {
  const { base, directory } = tempShare('electerm-ssh-confine-')
  const outside = path.join(base, 'outside.txt')
  const widget = makeWidget({ directory, password: 'ett_confine12345' })
  let conn
  let linked = true
  try {
    const { serverInfo } = await widget.start()
    fs.writeFileSync(path.join(directory, 'hello.txt'), 'sftp-ok')
    fs.mkdirSync(path.join(directory, 'sub'))
    fs.writeFileSync(path.join(directory, 'sub', 'nested.txt'), 'nested-ok')
    fs.writeFileSync(outside, 'outside-secret')
    try {
      fs.symlinkSync(outside, path.join(directory, 'out-link.txt'), 'file')
      fs.symlinkSync(path.join(directory, 'sub'), path.join(directory, 'in-link'), 'dir')
    } catch (e) {
      // Windows needs privileges to create symlinks; the rest still applies.
      if (process.platform !== 'win32' || e.code !== 'EPERM') throw e
      linked = false
    }
    const parsed = parseQuickConnect(serverInfo.url)
    conn = await connect(parsed.port, parsed.password)
    const sftp = await new Promise((resolve, reject) => {
      conn.sftp((err, s) => err ? reject(err) : resolve(s))
    })
    const read = p => sftpCall(sftp.readFile.bind(sftp), p, 'utf8')

    assert.equal(await read('hello.txt'), 'sftp-ok')
    assert.equal(await read('sub/nested.txt'), 'nested-ok')
    if (process.platform === 'win32') {
      assert.equal(await read('sub\\nested.txt'), 'nested-ok')
    } else {
      fs.writeFileSync(path.join(directory, 'sub\\nested.txt'), 'literal')
      assert.equal(await read('sub\\nested.txt'), 'literal')
      await assert.rejects(sftpCall(sftp.unlink.bind(sftp), 'hello.txt/'), { code: STATUS_CODE.FAILURE })
      assert.equal(await read('hello.txt'), 'sftp-ok')
    }
    // a path that does not exist yet must still be creatable
    await sftpCall(sftp.writeFile.bind(sftp), 'created.txt', 'created-ok')
    assert.equal(fs.readFileSync(path.join(directory, 'created.txt'), 'utf8'), 'created-ok')

    // Traversal is normalized within the share. Backslashes are literal on Unix.
    const refused = [
      '../outside.txt',
      '../../outside.txt',
      'sub/../../outside.txt',
      '..\\..\\outside.txt',
      '..\\..\\..\\outside.txt'
    ]
    if (linked) {
      await assert.rejects(read('out-link.txt'), { code: STATUS_CODE.PERMISSION_DENIED })
      const broken = path.join(directory, 'broken')
      fs.symlinkSync('missing.txt', broken, 'file')
      const attrs = await sftpCall(sftp.lstat.bind(sftp), 'broken')
      assert.ok(attrs.isSymbolicLink())
      await assert.rejects(read('broken'), { code: STATUS_CODE.NO_SUCH_FILE })
      await sftpCall(sftp.unlink.bind(sftp), 'broken')
      assert.equal(fs.lstatSync(broken, { throwIfNoEntry: false }), undefined)
      refused.push('in-link/../outside.txt')
      assert.equal(await read('in-link/nested.txt'), 'nested-ok')
    }
    for (const p of refused) {
      await assert.rejects(read(p), { code: STATUS_CODE.NO_SUCH_FILE })
    }
    assert.equal(fs.readFileSync(outside, 'utf8'), 'outside-secret')
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('a missing share returns a status and leaves the connection usable', async () => {
  const { base, directory } = tempShare('electerm-ssh-alive-')
  const widget = makeWidget({ directory, password: 'ett_alive12345' })
  let conn
  try {
    const { serverInfo } = await widget.start()
    fs.rmdirSync(directory)
    const parsed = parseQuickConnect(serverInfo.url)
    conn = await connect(parsed.port, parsed.password)
    const sftp = await sftpCall(conn.sftp.bind(conn))
    const read = p => sftpCall(sftp.readFile.bind(sftp), p, 'utf8')
    await assert.rejects(read('hello.txt'), { code: STATUS_CODE.NO_SUCH_FILE })
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'hello.txt'), 'sftp-ok')
    assert.equal(await read('hello.txt'), 'sftp-ok')
  } finally {
    if (conn) conn.end()
    await widget.stop()
    fs.rmSync(base, { recursive: true, force: true })
  }
})
