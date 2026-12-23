const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/common/resolve.js')

describe('resolve with a backslash in a unix file name', () => {
  test('joins with a slash and keeps the name', async () => {
    const { default: resolve } = await load()
    assert.equal(
      resolve('/run/systemd/generator', 'dev-disk-by\\x2duuid.swap'),
      '/run/systemd/generator/dev-disk-by\\x2duuid.swap'
    )
    assert.equal(resolve('/', 'a\\b'), '/a\\b')
    assert.equal(resolve('/srv/a\\b', 'c'), '/srv/a\\b/c')
    assert.equal(resolve('/srv/a\\b/', 'c'), '/srv/a\\b/c')
    assert.equal(resolve('/srv', '/etc/a\\b'), '/etc/a\\b')
  })

  test('goes up to the real parent folder', async () => {
    const { default: resolve } = await load()
    assert.equal(resolve('/srv/a\\b', '..'), '/srv')
    assert.equal(resolve('/a\\b', '..'), '/')
  })

  test('Windows and WSL paths stay as they are', async () => {
    const { default: resolve } = await load()
    assert.equal(resolve('/', 'C:\\'), 'C:\\')
    assert.equal(resolve('/', 'C:/foo'), 'C:\\foo')
    assert.equal(resolve('C:\\foo', 'bar'), 'C:\\foo\\bar')
    assert.equal(resolve('C:\\foo', '..'), 'C:')
    assert.equal(resolve('/', '\\\\wsl.localhost\\Ubuntu'), '\\\\wsl.localhost\\Ubuntu')
    assert.equal(resolve('\\\\wsl.localhost\\Ubuntu', 'home'), '\\\\wsl.localhost\\Ubuntu\\home')
    assert.equal(resolve('/C:/Users', 'me'), '/C:/Users/me')
    assert.equal(resolve('/C:\\Users', 'me'), '/C:\\Users\\me')
  })
})
