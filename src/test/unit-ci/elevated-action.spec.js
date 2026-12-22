const { test } = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { PassThrough } = require('node:stream')
const { sudoFileAction, canRetry, parseListing } = require('../../app/server/elevated-action')

test('only eligible interactive operations with permission errors can retry', () => {
  const session = { client: { exec () {} } }
  for (const op of ['listPage', 'list', 'mkdir', 'touch', 'mv', 'rename', 'rm', 'rmdir', 'chmod']) {
    assert.equal(canRetry(session, op, ['/data'], { code: 3 }), true)
    assert.equal(canRetry(session, op, ['/data'], { code: 2 }), false)
  }
  assert.equal(canRetry(session, 'mv', ['/data'], { message: 'mv: abc: Permission denied' }), true)
  assert.equal(canRetry(session, 'listPage', ['/data', 'next'], { code: 3 }), false)
  assert.equal(canRetry(session, 'cp', ['/data'], { code: 3 }), false)
})

test('reject invalid requests before opening a channel', async () => {
  const session = { client: { exec () { assert.fail() } } }
  for (const args of [['rmdir', '/'], ['rm', '/tmp/..'], ['rm', '/tmp/\nfoo'], ['chmod', '/file', '7777'],
    ['chmod', '/file', '777;'], ['rename', '/foo', '/foo/bar'], ['mv', '/foo', '../bar'], ['exec', '/foo']]) {
    await assert.rejects(sudoFileAction(session, args[0], args[1], args[2], ''), /Invalid sudo file/)
  }
})

test('Linux listings preserve file types, sizes, modes, hidden names and embedded newlines', () => {
  const data = Buffer.from('.file\nx\0f600 14 1.5 2 3 4\0folder\0d755 0 1 2 3 4\0link\0l777 5 0 0 0 0\0')
  const files = parseListing(data)
  assert.deepEqual(files.map(f => f.type), ['-', 'd', 'l'])
  assert.equal(files[0].name, '.file\nx')
  assert.equal(files[0].mode, 0o100600)
  assert.equal(files[0].accessTime, 1500)
  assert.throws(() => parseListing(data.subarray(0, -1)))
})

// Exercise the actual fixed scripts in an isolated directory under our own UID.
test('create, list, change permissions, rename, move and remove without clobbering', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const base = fs.mkdtempSync(join(tmpdir(), 'et-actions-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const session = {
    client: {
      exec (cmd, cb) {
        assert.ok(cmd.startsWith('sudo -n -- /bin/sh -c '))
        const child = spawn('/bin/sh', ['-c', cmd.slice('sudo -n -- '.length)])
        const stream = new PassThrough({ autoDestroy: false })
        stream.stderr = child.stderr
        stream.close = () => child.kill()
        cb(null, stream)
        child.stdout.pipe(stream)
        child.on('close', code => stream.emit('close', code))
      }
    }
  }
  const run = (op, path, target) => sudoFileAction(session, op, path, target, '')
  const file = join(base, ".test ' $(false)")
  const dir = join(base, '子目录')
  const other = join(base, 'other')
  const moved = join(dir, 'moved')
  await run('mkdir', dir)
  await run('touch', file)
  fs.writeFileSync(file, 'keep')
  await assert.rejects(run('touch', file))
  await run('chmod', file, '640')
  assert.equal(fs.statSync(file).mode & 0o777, 0o640)
  const files = await run('list', base)
  assert.equal(files.find(f => f.type === '-').size, 4)
  assert.equal(files.find(f => f.type === 'd').name, '子目录')
  await run('rename', file, other)
  await run('mv', other, moved)
  await run('touch', file)
  await assert.rejects(run('mv', moved, file))
  assert.equal(fs.readFileSync(moved, 'utf8'), 'keep')
  fs.symlinkSync(dir, other)
  await assert.rejects(run('rmdir', other))
  await assert.rejects(run('chmod', other, '777'))
  await run('rm', other)
  await run('rm', file)
  await run('rmdir', dir)
  assert.deepEqual(fs.readdirSync(base), [])
})
