const { test } = require('node:test')
const assert = require('node:assert/strict')
const browsing = import('../../client/components/sftp/synchronized-browsing.js')

test('linked folders use matching entries under independent roots', async () => {
  const { synchronizedPaths } = await browsing
  assert.deepEqual(synchronizedPaths('/src', '/var/www', 'my project'), {
    local: '/src/my project', remote: '/var/www/my project'
  })
  assert.deepEqual(synchronizedPaths('/src/my project', '/var/www/my project'), {
    local: '/src', remote: '/var/www'
  })
  assert.equal(synchronizedPaths('/', '/www'), null)
  assert.equal(synchronizedPaths('/src', '/'), null)
  for (const name of ['', '.', '..', '/tmp', '../etc', 'a/b', 'a\0b']) {
    assert.equal(synchronizedPaths('/src', '/www', name), null)
  }
  assert.deepEqual(synchronizedPaths('/', '/', 'C:\\notes'), {
    local: '/C:\\notes', remote: '/C:\\notes'
  })
})

test('linked Windows folders cannot be redirected by remote names', async t => {
  const { synchronizedPaths } = await browsing
  global.window = { pre: { sep: '\\' } }
  t.after(() => { delete global.window })
  assert.deepEqual(synchronizedPaths('C:\\src', '/var/www', 'assets'), {
    local: 'C:\\src\\assets', remote: '/var/www/assets'
  })
  assert.deepEqual(synchronizedPaths('C:\\src\\assets', '/var/www/assets'), {
    local: 'C:\\src', remote: '/var/www'
  })
  for (const local of ['C:/src/assets', 'C:\\src\\assets\\', 'C:/src\\assets/']) {
    assert.deepEqual(synchronizedPaths(local, '/var/www/assets'), {
      local: 'C:\\src', remote: '/var/www'
    })
  }
  for (const root of ['C:/', 'C:\\', '\\\\wsl.localhost\\Ubuntu\\']) {
    assert.deepEqual(synchronizedPaths(root, '/var/www'), { local: '/', remote: '/var' })
  }
  assert.equal(synchronizedPaths('/', '/var/www', 'C:'), null)
  for (const name of ['D:', 'D:\\notes', '\\\\host\\share', '..\\other', 'alias.', 'alias ']) {
    assert.equal(synchronizedPaths('C:\\src', '/var/www', name), null)
  }
})
