/**
 * Without exec the remote delete falls back from `rm -rf` to SFTP calls. A link
 * to a folder was listed there like the folder itself, which deleted the files
 * of the linked folder and kept the link.
 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { promisify } = require('util')
const { Client } = require('@electerm/ssh2')
const { Stats } = require('@electerm/ssh2/lib/protocol/SFTP')
const { Sftp } = require('../../app/server/session-sftp')
const { widgetRun } = require('../../app/widgets/widget-ssh-server')

test('deleting a link to a folder keeps the files of that folder', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-folder-link-'))
  const password = 'ett_a1b2c3d4e5f6'
  const widget = widgetRun({ host: '127.0.0.1', port: 0, directory, password }, { log: () => {}, event: () => {} })
  const client = new Client()
  const session = new Sftp({}, null, true)
  try {
    fs.mkdirSync(path.join(directory, 'site/img'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'site/index.html'), 'index')
    fs.writeFileSync(path.join(directory, 'site/img/logo.png'), 'logo')

    const { serverInfo } = await widget.start()
    await new Promise((resolve, reject) => {
      client.once('ready', resolve).once('error', reject).connect({
        host: '127.0.0.1',
        port: Number(new URL(serverInfo.url).port),
        username: 'test',
        password
      })
    })
    Object.assign(session, { client, enableSsh: true, initOptions: {} })
    session.sftp = await promisify(client.sftp.bind(client))()

    for (const remotePath of ['/current', '/current/']) {
      // Junctions do not require Windows symlink privileges.
      fs.symlinkSync(path.join(directory, 'site'), path.join(directory, 'current'),
        process.platform === 'win32' ? 'junction' : 'dir')
      assert.equal(await session.rmdir(remotePath), 1)
      assert.deepEqual(fs.readdirSync(directory), ['site'])
      assert.equal(fs.readFileSync(path.join(directory, 'site/img/logo.png'), 'utf8'), 'logo')
      assert.equal(fs.readFileSync(path.join(directory, 'site/index.html'), 'utf8'), 'index')
    }
  } finally {
    client.end()
    await widget.stop()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('directory deletion uses the same link path for exec, LSTAT and REMOVE', async () => {
  const session = new Sftp({}, null, true)
  const calls = []
  session.rmrf = async p => {
    calls.push(['exec', p])
    throw new Error('exec disabled')
  }
  session.sftp = {
    lstat (p, cb) {
      calls.push(['lstat', p])
      cb(null, new Stats({ mode: p.endsWith('/') ? 0o40755 : 0o120777 }))
    },
    unlink (p, cb) {
      calls.push(['unlink', p])
      cb()
    }
  }
  await session.rmdir('/current///')
  assert.deepEqual(calls, [['exec', '/current'], ['lstat', '/current'], ['unlink', '/current']])
})

test('refuse ambiguous directory targets before running any delete command', async () => {
  const session = new Sftp({}, null, true)
  session.rmrf = assert.fail
  for (const p of ['', '/', '///', 'C:/', '/C://', '.', '/current/./', 'site/../']) {
    await assert.rejects(session.rmdir(p), /Invalid directory path/)
  }
})

test('missing type bits in both LSTAT and READDIR prevent recursion', async () => {
  const session = new Sftp({}, null, true)
  for (const attrs of [{}, { mode: 0o755 }]) {
    session.sftp = {
      lstat (p, cb) { cb(null, new Stats(attrs)) },
      readdir (p, cb) {
        assert.equal(p, '/')
        cb(null, [
          { filename: 'Current', attrs: { mode: 0o40755 } },
          { filename: 'current', longname: 'drwxr-xr-x', attrs }
        ])
      },
      unlink: assert.fail,
      rmdir: assert.fail
    }
    await assert.rejects(session.rmdir('/current'), /Cannot confirm directory/)
  }
})

test('use explicit parent entry types when LSTAT only reports permissions', async () => {
  const session = new Sftp({}, null, true)
  const calls = []
  session.sftp = {
    lstat (p, cb) { cb(null, new Stats({ mode: 0o755 })) },
    readdir (p, cb) {
      calls.push(['list', p])
      if (p === '.') return cb(null, [{ filename: 'current', attrs: { mode: 0o120777 } }])
      if (p === 'C:/') return cb(null, [{ filename: 'site', attrs: { mode: 0o40755 } }])
      assert.equal(p, 'C:/site')
      cb(null, [])
    },
    unlink (p, cb) { calls.push(['unlink', p]); cb() },
    rmdir (p, cb) { calls.push(['rmdir', p]); cb() }
  }
  await session.rmdir('current/')
  await session.rmdir('C:/site/')
  assert.deepEqual(calls, [
    ['list', '.'], ['unlink', 'current'],
    ['list', 'C:/'], ['list', 'C:/site'], ['rmdir', 'C:/site']
  ])
})

test('verify a child identified as a directory only by its longname', async () => {
  const session = new Sftp({}, null, true)
  const removed = []
  session.sftp = {
    lstat (p, cb) { cb(null, new Stats({ mode: p === '/site' ? 0o40755 : 0o120777 })) },
    readdir (p, cb) {
      assert.equal(p, '/site')
      cb(null, [{ filename: 'deploy', longname: 'deploy', attrs: {} }])
    },
    unlink (p, cb) { removed.push(p); cb() },
    rmdir (p, cb) { removed.push(p); cb() }
  }
  await session.rmdir('/site/')
  assert.deepEqual(removed, ['/site/deploy', '/site'])
})
