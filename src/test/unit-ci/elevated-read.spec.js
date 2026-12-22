process.env.NODE_ENV = 'development'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { Readable, PassThrough } = require('node:stream')
const { registerHooks } = require('node:module')
const { readPreview } = require('../../app/server/elevated-read')
const hooks = registerHooks({
  resolve (name, context, next) {
    return next(name === 'original-fs' ? 'node:fs' : name, context)
  }
})
const { Transfer } = require('../../app/server/transfer')
hooks.deregister()

test('remote text limits use byte counts and include the upper boundary', async () => {
  const { remoteFileMode } = await import('../../client/components/sftp/preview-policy.js')
  const mib = 1024 * 1024
  assert.equal(remoteFileMode(3 * mib), 'edit')
  assert.equal(remoteFileMode(3 * mib + 1), 'preview')
  assert.equal(remoteFileMode(16 * mib), 'preview')
  assert.equal(remoteFileMode(16 * mib + 1), 'download')
  const session = {
    withFileHandle: fn => fn(),
    sftp: { createReadStream: () => Readable.from([Buffer.alloc(16 * mib), Buffer.alloc(1)]) }
  }
  await assert.rejects(readPreview(session, '/grew'), /16 MiB/)
  const bytes = Buffer.from('中文')
  session.sftp.createReadStream = () => Readable.from([bytes.subarray(0, 1), bytes.subarray(1)])
  assert.deepEqual(await readPreview(session, '/ok'), { bytes: 6, text: '中文' })
})

test('only a permission error on an SSH file offers a sudo retry', async () => {
  let code = 3
  const session = {
    withFileHandle: fn => fn(),
    client: { exec: () => assert.fail('unexpected sudo') },
    sftp: { createReadStream () { throw Object.assign(new Error('denied'), { code }) } }
  }
  assert.deepEqual(await readPreview(session, '/restricted'), { denied: true })
  await assert.rejects(readPreview(session, 'relative'), /denied/)
  code = 2
  await assert.rejects(readPreview(session, '/missing'), /denied/)
})

// Run the generated shell command as the test user, without invoking sudo.
for (const scenario of ['download', 'cancel', 'missing', 'link', 'preview']) {
  test('protected read: ' + scenario, { skip: process.platform === 'win32', timeout: 7000 }, async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'et-read-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const remotePath = join(root, "read ' $(false)\nfile")
    const localPath = join(root, 'out')
    const data = Buffer.from('hello 世界\n'.repeat(12000))
    fs.writeFileSync(localPath, 'previous')
    if (scenario === 'link') fs.symlinkSync(localPath, remotePath)
    else if (scenario !== 'missing') fs.writeFileSync(remotePath, data)
    let calls = 0
    const sftp = {
      open (path, mode, cb) { cb(Object.assign(new Error('permission'), { code: 3 })) },
      createReadStream () { throw Object.assign(new Error('permission'), { code: 3 }) },
      end () {}
    }
    const conn = {
      sftp: cb => cb(null, sftp),
      exec (cmd, cb) {
        calls++
        assert.ok(cmd.startsWith('sudo -n -- /bin/sh -c '))
        const child = spawn('/bin/sh', ['-c', cmd.slice('sudo -n -- '.length)])
        const channel = new PassThrough({ autoDestroy: false })
        channel.stderr = child.stderr
        channel.close = () => child.kill()
        cb(null, channel)
        child.stdout.pipe(channel)
        child.on('close', code => channel.emit('close', code))
      }
    }
    if (scenario === 'preview') {
      const result = await readPreview({ client: conn, sftp, withFileHandle: fn => fn() }, remotePath, '')
      assert.equal(result.text, data.toString())
      return
    }
    const { promise, resolve } = Promise.withResolvers()
    let reply
    const ws = {
      once (fn) { reply = fn },
      close () {},
      s (frame) {
        if (frame.id === 'transfer:permission:test') reply({ approved: scenario !== 'cancel', password: '' })
        if (/^transfer:(err|end):/.test(frame.id)) resolve(frame)
      }
    }
    const tr = new Transfer({
      id: 'test', ws, conn, sftp, type: 'download', remotePath, localPath, options: { promptForSudo: true }
    })
    t.after(() => tr.destroy())
    const frame = await promise
    assert.equal(calls, scenario === 'cancel' ? 0 : 1)
    if (scenario === 'download') {
      assert.equal(frame.data?.transferred, data.length)
      assert.deepEqual(fs.readFileSync(localPath), data)
    } else {
      assert.ok(frame.error)
      assert.equal(fs.readFileSync(localPath, 'utf8'), 'previous')
    }
    assert.equal(fs.readdirSync(root).some(file => file.startsWith('.electerm-')), false)
  })
}
