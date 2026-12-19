const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Sftp } = require('../../app/server/session-sftp')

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
