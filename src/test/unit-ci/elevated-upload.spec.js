process.env.NODE_ENV = 'development'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const { join } = require('node:path')
const { spawn } = require('node:child_process')
const { Writable, PassThrough } = require('node:stream')
const { registerHooks } = require('node:module')
const hooks = registerHooks({
  resolve (name, context, next) {
    return next(name === 'original-fs' ? 'node:fs' : name, context)
  }
})
const { Transfer } = require('../../app/server/transfer')
hooks.deregister()

for (const scenario of ['cancel', 'unrelated', 'approve', 'password', 'short read', 'symlink', 'hardlink', 'create', 'empty', 'editor']) {
  const approved = !['cancel', 'unrelated'].includes(scenario)
  test('SFTP upload permission: ' + scenario, { skip: process.platform === 'win32', timeout: 8000 }, async t => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'electerm-upload-'))
    const localPath = join(dir, 'input')
    const remotePath = join(dir, "test ' $file $(false)\nmore")
    const original = join(dir, 'original')
    const editorText = scenario === 'editor' ? "测试\n$HOME ' quoted" : undefined
    fs.writeFileSync(localPath, editorText ?? Buffer.alloc(scenario === 'empty' ? 0 : 150000, 42))
    fs.writeFileSync(original, 'old')
    if (scenario === 'symlink') fs.symlinkSync(original, remotePath)
    else if (scenario === 'hardlink') fs.linkSync(original, remotePath)
    else if (scenario !== 'create') fs.writeFileSync(remotePath, 'old', { mode: 0o640 })
    const { promise, resolve } = Promise.withResolvers()
    let reply
    let prompts = 0
    let runs = 0
    const ws = {
      once (cb) { reply = cb },
      close () {},
      s (frame) {
        if (frame.id === 'transfer:permission:test') {
          prompts++
          if (scenario === 'short read') fs.truncateSync(localPath, 5)
          reply({ approved, password: scenario === 'password' ? 'dummy-only' : '' })
        }
        if (/^transfer:(end|err):/.test(frame.id)) resolve(frame.id)
      }
    }
    const sftp = {
      createWriteStream () {
        return new Writable({
          write (data, enc, done) { done(Object.assign(new Error('denied'), { code: 3 })) }
        })
      },
      open (path, flags, cb) {
        cb(Object.assign(new Error('denied'), { code: scenario === 'unrelated' ? 4 : 3 }))
      },
      end () {}
    }
    const conn = {
      sftp: cb => cb(null, sftp),
      exec (cmd, cb) {
        runs++
        // Exercise the exact quoted remote command locally, without sudo.
        const match = cmd.match(/^sudo (?:-n|-S -p [a-f0-9-]+) -- (\/bin\/sh -c [\s\S]+)$/)
        assert.ok(match)
        const child = spawn('/bin/sh', ['-c', match[1]])
        let authenticated = scenario !== 'password'
        const channel = new Writable({
          autoDestroy: false,
          write (data, enc, next) {
            if (!authenticated) {
              assert.equal(data.toString(), 'dummy-only\n')
              authenticated = true
              child.stdout.resume()
              return next()
            }
            child.stdin.write(data, next)
          },
          final (next) { child.stdin.end(next) }
        })
        channel.stderr = new PassThrough()
        child.stderr.pipe(channel.stderr)
        child.stdout.on('data', data => channel.emit('data', data))
        if (!authenticated) {
          child.stdout.pause()
          assert.ok(!cmd.includes('dummy-only'))
          const prompt = cmd.split(' ')[3]
          setImmediate(() => {
            channel.stderr.write(prompt.slice(0, 5))
            channel.stderr.write(prompt.slice(5))
          })
        }
        channel.close = () => child.kill()
        child.on('close', code => channel.emit('close', code))
        cb(null, channel)
      }
    }
    const tr = new Transfer({
      id: 'test', ws, sftp, conn, editorText, localPath: editorText ? undefined : localPath, remotePath, type: 'upload', encode: 'utf-8', options: { promptForSudo: true }
    })
    t.after(() => {
      tr.destroy()
      tr.kill()
      fs.rmSync(dir, { recursive: true, force: true })
    })
    const success = ['password', 'approve', 'create', 'empty', 'editor'].includes(scenario)
    const result = await promise
    assert.equal(prompts, scenario === 'unrelated' ? 0 : 1)
    assert.equal(runs, approved ? 1 : 0)
    assert.equal(result, success ? 'transfer:end:test' : 'transfer:err:test')
    assert.deepEqual(fs.readFileSync(remotePath), fs.readFileSync(success ? localPath : original))
    if (success) assert.equal(fs.statSync(remotePath).mode & 0o777, scenario === 'create' ? 0o600 : 0o640)
    assert.equal(fs.readdirSync(dir).length, 3)
  })
}
