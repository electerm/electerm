const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync, mkdirSync, realpathSync, symlinkSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const localCwd = require('../../app/server/local-cwd')

test('the native cwd reply belongs to this session, not a client-supplied process id', {
  skip: !localCwd.supportsLocalCwd
}, async (t) => {
  assert.equal(typeof localCwd.replyStartupLocalCwd, 'function')
  const root = mkdtempSync(join(tmpdir(), 'startup-cwd-'))
  const target = join(root, 'Downloads [資料]')
  mkdirSync(target)
  const child = spawn(process.execPath, ['-e', "process.stdout.write('ready'); setInterval(() => {}, 1000)"], {
    cwd: target,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  t.after(async () => {
    const closed = once(child, 'close')
    child.kill()
    await closed
    rmSync(root, { recursive: true, force: true })
  })
  await once(child.stdout, 'data')
  const replies = []
  await localCwd.replyStartupLocalCwd(
    { isLocal: true, term: { pid: child.pid } },
    { readyState: 1, s: value => replies.push(value) },
    { requestId: 'startup-1', pid: process.pid }
  )
  assert.deepEqual(replies, [{
    action: 'local-cwd-response', requestId: 'startup-1', cwd: realpathSync(target)
  }])
  const alias = join(root, 'download-link')
  symlinkSync(target, alias)
  for (const directory of [target + '/', alias, join(target, '..', 'Downloads [資料]')]) {
    const matched = []
    await localCwd.replyStartupLocalCwd(
      { isLocal: true, term: { pid: child.pid } },
      { readyState: 1, s: value => matched.push(value) },
      { requestId: 'startup-alias', directory }
    )
    assert.equal(matched[0].cwd, directory, 'same directory after native path normalization: ' + directory)
  }
})

test('remote sessions return unknown and never inspect a local process', async () => {
  assert.equal(typeof localCwd.replyStartupLocalCwd, 'function')
  const replies = []
  await localCwd.replyStartupLocalCwd(
    { isLocal: false },
    { readyState: 1, s: value => replies.push(value) },
    { requestId: 'startup-2' }
  )
  assert.deepEqual(replies, [{ action: 'local-cwd-response', requestId: 'startup-2', cwd: '' }])
})

test('invalid control requests and closed sockets produce no reply', async () => {
  assert.equal(typeof localCwd.replyStartupLocalCwd, 'function')
  const replies = []
  const socket = { readyState: 1, s: value => replies.push(value) }
  await localCwd.replyStartupLocalCwd({ isLocal: false }, socket, {})
  await localCwd.replyStartupLocalCwd({ isLocal: false }, socket, { requestId: 'x'.repeat(100) })
  socket.readyState = 3
  await localCwd.replyStartupLocalCwd({ isLocal: false }, socket, { requestId: 'closed' })
  assert.deepEqual(replies, [])
})
