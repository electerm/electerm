// Load package.json from the source tree when fs imports runtime-constants.
process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { generateKeyPairSync, randomInt } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { promisify } = require('node:util')
const FtpSrv = require('@electerm/ftp-srv')
const { Client, Server, utils } = require('@electerm/ssh2')
const { fsExport } = require('../../app/lib/fs')
const { Ftp } = require('../../app/server/session-ftp')
const { Sftp } = require('../../app/server/session-sftp')
const { widgetRun } = require('../../app/widgets/widget-local-ftp-server')

const { STATUS_CODE, flagsToString } = utils.sftp

function serveFiles (sftp, root) {
  const files = new Map()
  sftp.on('OPEN', (id, path, flags) => {
    try {
      const fd = fs.openSync(join(root, path), flagsToString(flags))
      files.set(String(fd), fd)
      sftp.handle(id, Buffer.from(String(fd)))
    } catch {
      sftp.status(id, STATUS_CODE.FAILURE)
    }
  })
  sftp.on('LSTAT', (id, path) => {
    const stat = fs.lstatSync(join(root, path), { throwIfNoEntry: false })
    if (stat) sftp.attrs(id, stat)
    else sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
  })
  sftp.on('CLOSE', (id, handle) => {
    fs.closeSync(files.get(handle.toString()))
    sftp.status(id, STATUS_CODE.OK)
  })
}

const panels = {
  async local (t, root) {
    return path => fsExport.touch(join(root, path))
  },
  async sftp (t, root) {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
    })
    const server = new Server({ hostKeys: [privateKey] }, client => {
      client.on('error', () => {})
      client.on('authentication', auth => auth.accept())
      client.on('session', accept => {
        accept().on('sftp', accept => serveFiles(accept(), root))
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const client = new Client()
    t.after(() => {
      client.end()
      server.close()
    })
    client.connect({ host: '127.0.0.1', port: server.address().port, username: 'user', password: 'test' })
    await once(client, 'ready')
    const session = new Sftp({}, null, true)
    session.sftp = await promisify(client.sftp.bind(client))()
    return path => session.touch(path)
  },
  async ftp (t, root, options = {}) {
    const firstPort = randomInt(20000, 48000)
    const server = new FtpSrv({
      url: 'ftp://127.0.0.1:0',
      endOnProcessSignal: false,
      pasv_url: '127.0.0.1',
      pasv_min: firstPort,
      pasv_max: firstPort + 32,
      anonymous: true,
      ...options
    })
    server.on('login', (data, resolve) => resolve({ root }))
    await server.listen()
    t.after(() => server.close())
    const session = new Ftp({ host: '127.0.0.1', port: server.server.address().port, user: 'anonymous', password: 'test' })
    return path => session.touch(path)
  }
}

function testFolder (t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'electerm-new-file-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

for (const [type, connect] of Object.entries(panels)) {
  test(`${type}: a new file does not empty an existing file with the same name`, async t => {
    const root = testFolder(t)
    const touch = await connect(t, root)
    fs.mkdirSync(join(root, 'sub'))
    for (const name of ['notes.txt', '.env', 'sub/план 1.md']) {
      fs.writeFileSync(join(root, name), 'keep me')
      await assert.rejects(touch('/' + name), /file already exists/i)
      assert.equal(fs.readFileSync(join(root, name), 'utf8'), 'keep me')
    }
    await touch('/sub/notes.txt')
    assert.equal(fs.readFileSync(join(root, 'sub/notes.txt'), 'utf8'), '')
  })
}

test('ssh fallback: reject existing names without updating their timestamps', async t => {
  const shell = process.platform === 'win32'
    ? join(process.env.ProgramFiles || '', 'Git', 'bin', 'sh.exe')
    : '/bin/sh'
  if (!fs.existsSync(shell)) return t.skip('requires a POSIX shell')
  const root = testFolder(t)
  const session = new Sftp({}, null, true)
  session.initSshFsFallback({})
  session.sftp.runCmd = async command => {
    const { stdout } = await promisify(execFile)(shell, ['-c', command], { cwd: root })
    return stdout
  }
  const existing = join(root, '.env')
  fs.writeFileSync(existing, 'keep me')
  fs.utimesSync(existing, 1000, 1000)
  await assert.rejects(session.touch('.env'), /file already exists/i)
  assert.equal(fs.statSync(existing).mtimeMs, 1000000)
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep me')
  const name = "user's $notes.txt"
  await session.touch(name)
  assert.equal(fs.readFileSync(join(root, name), 'utf8'), '')
})

for (const command of ['SIZE', 'MDTM']) {
  test(`ftp: report unlisted files when only ${command} can see them`, async t => {
    const root = testFolder(t)
    const blacklist = [command === 'SIZE' ? 'MDTM' : 'SIZE']
    const touch = await panels.ftp(t, root, { file_format: () => '', blacklist })
    for (const content of ['keep me', '']) {
      fs.writeFileSync(join(root, '.env'), content)
      await assert.rejects(touch('/.env'), /file already exists/i)
      assert.equal(fs.readFileSync(join(root, '.env'), 'utf8'), content)
    }
  })
}

test('ftp: a listed name is taken even without SIZE or MDTM', async t => {
  const root = testFolder(t)
  const touch = await panels.ftp(t, root, { blacklist: ['SIZE', 'MDTM'] })
  fs.writeFileSync(join(root, 'notes.txt'), 'keep me')
  await assert.rejects(touch('/notes.txt'), /file already exists/i)
  assert.equal(fs.readFileSync(join(root, 'notes.txt'), 'utf8'), 'keep me')
})

test('ftp: allow creation in a folder without LIST permission', async t => {
  const root = testFolder(t)
  const touch = await panels.ftp(t, root, { blacklist: ['LIST'] })
  await touch('/new.txt')
  assert.equal(fs.readFileSync(join(root, 'new.txt'), 'utf8'), '')
  await assert.rejects(touch('/new.txt'), /file already exists/i)
})

test('ftp: preserve unlisted files when the server also hides metadata', async t => {
  const root = testFolder(t)
  const touch = await panels.ftp(t, root, { file_format: () => '', blacklist: ['MDTM', 'SIZE'] })
  fs.writeFileSync(join(root, '.env'), 'keep me')
  await touch('/.env')
  assert.equal(fs.readFileSync(join(root, '.env'), 'utf8'), 'keep me')
})

test('ftp: never fall back to STOR if the server refuses APPE', async t => {
  const root = testFolder(t)
  const touch = await panels.ftp(t, root, { blacklist: ['APPE'] })
  await assert.rejects(touch('/new.txt'), { code: 502 })
  assert.equal(fs.existsSync(join(root, 'new.txt')), false)
})

test('ftp: the built-in server keeps flag-like parts of a filename', async t => {
  const root = testFolder(t)
  const widget = widgetRun({ host: '127.0.0.1', port: 0, directory: root, anonymous: true })
  const { serverInfo } = await widget.start()
  t.after(() => widget.stop())
  const port = Number(new URL(serverInfo.url).port)
  const ftp = new Ftp({ host: '127.0.0.1', port, user: 'anonymous' })
  fs.writeFileSync(join(root, 'notes 1.txt'), 'keep me')
  await ftp.touch('/notes -a 1.txt')
  assert.equal(fs.readFileSync(join(root, 'notes -a 1.txt'), 'utf8'), '')
  assert.equal(fs.readFileSync(join(root, 'notes 1.txt'), 'utf8'), 'keep me')
  fs.mkdirSync(join(root, 'notes -a 1'))
  await ftp.touch('/notes -a 1/new.txt')
  assert.equal(fs.readFileSync(join(root, 'notes -a 1', 'new.txt'), 'utf8'), '')
})
