const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Sftp } = require('../../app/server/session-sftp')

test('clipboard uploads respect the negotiated SFTP packet size for the open handle', async () => {
  const session = new Sftp({}, null, true)
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const handle = Buffer.from('file')
  const writes = []
  const removed = []
  let limit = 3
  session.sftp = {
    open (path, flags, mode, cb) { cb(null, handle) },
    getMaxWriteLength (h) {
      assert.equal(h, handle)
      return limit
    },
    write (h, data, offset, length, position, cb) {
      writes.push([position, data.subarray(offset, offset + length).toString('hex')])
      cb()
    },
    close (h, cb) { cb() },
    unlink (path, cb) { removed.push(path); cb() }
  }
  const upload = () => session.uploadClipboardImage(png.toString('base64'))
  await upload()
  assert.deepEqual(writes, [[0, '89504e'], [3, '470d0a'], [6, '1a0a']])
  assert.equal(removed.length, 0)
  limit = 0
  await assert.rejects(upload(), /packet limit/)
  assert.equal(writes.length, 3)
  assert.equal(removed.length, 1)
})

test('clipboard uploads create private files and only clean up files they opened', async () => {
  const session = new Sftp({}, null, true)
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
  const actions = []
  let collision = true
  session.sftp = {
    open (path, flags, mode, cb) {
      assert.equal(flags, 'wx')
      assert.equal(mode, 0o600)
      actions.push(['open', path])
      cb(collision ? new Error('already exists') : null, path)
    },
    write (handle, data, offset, length, position, cb) {
      cb(new Error('disk full'))
    },
    close (handle, cb) {
      actions.push(['close', handle])
      cb()
    },
    unlink (path, cb) {
      actions.push(['unlink', path])
      cb()
    }
  }
  await assert.rejects(session.uploadClipboardImage('invalid'), /Invalid clipboard PNG/)
  assert.equal(actions.length, 0)
  await assert.rejects(session.uploadClipboardImage(png), /already exists/)
  assert.equal(actions.length, 1)
  collision = false
  await assert.rejects(session.uploadClipboardImage(png), /disk full/)
  const path = actions[1][1]
  assert.notEqual(path, actions[0][1])
  assert.deepEqual(actions.slice(1), [['open', path], ['close', path], ['unlink', path]])
})
