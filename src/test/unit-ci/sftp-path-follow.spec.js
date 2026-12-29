const { test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/components/sftp/sftp-path-follow.js')

test('enabling follow jumps to a cwd that is already known', async () => {
  const { getFollowCwdUpdate } = await load()
  const cwd = '/srv/salt/nginx/prd'
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: false, cwd },
      { sftpPathFollowSsh: true, cwd }
    ),
    cwd,
    'cd first, then enable the follow button'
  )
})

test('cwd changes while follow is enabled still update the directory', async () => {
  const { getFollowCwdUpdate } = await load()
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: true, cwd: '/srv/salt/nginx/prd' },
      { sftpPathFollowSsh: true, cwd: '/var/log' }
    ),
    '/var/log'
  )
})

test('does not jump without enabling or when follow is turned off', async () => {
  const { getFollowCwdUpdate } = await load()
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: false, cwd: '/a' },
      { sftpPathFollowSsh: false, cwd: '/b' }
    ),
    ''
  )
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: true, cwd: '/a' },
      { sftpPathFollowSsh: false, cwd: '/a' }
    ),
    ''
  )
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: true, cwd: '/a' },
      { sftpPathFollowSsh: true, cwd: '/a' }
    ),
    ''
  )
  assert.equal(
    getFollowCwdUpdate(
      { sftpPathFollowSsh: false, cwd: '' },
      { sftpPathFollowSsh: true, cwd: '' }
    ),
    ''
  )
})
