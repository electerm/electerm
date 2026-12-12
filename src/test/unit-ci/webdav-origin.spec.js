const { test } = require('node:test')
const assert = require('node:assert/strict')

test('WebDAV credentials follow same-origin paths and require fresh authentication for a different origin', async () => {
  const { bindWebdavCredentials } = await import('../../client/common/webdav-origin.js')
  const legacy = { webdavServerUrl: 'https://one.example/dav', webdavUsername: 'alice', webdavPassword: 'old' }
  const same = { ...legacy, webdavServerUrl: 'https://ONE.example:443/other' }
  bindWebdavCredentials(legacy, same)
  assert.equal(same.webdavAuthOrigin, 'https://one.example')
  for (const webdavServerUrl of ['http://one.example', 'https://one.example:8443', 'https://two.example', 'invalid']) {
    const next = { ...same, webdavServerUrl }
    assert.throws(() => bindWebdavCredentials(same, next), /credentials/)
    assert.throws(() => bindWebdavCredentials(same, next, same.webdavAuthOrigin), /credentials/)
  }
  const anonymous = { ...same, webdavServerUrl: 'https://two.example', webdavUsername: '', webdavPassword: '' }
  assert.throws(() => bindWebdavCredentials(same, anonymous), /credentials/)
  const entered = { ...same, webdavServerUrl: 'https://two.example', webdavUsername: 'bob', webdavPassword: 'new' }
  bindWebdavCredentials(same, entered, 'https://two.example')
  assert.equal(entered.webdavAuthOrigin, 'https://two.example')
})

test('the WebDAV HTTP client permits same-origin redirects and refuses origin changes', async t => {
  const axios = require('axios')
  const logPath = require.resolve('../../app/common/log')
  require.cache[logPath] = { exports: { info () {}, error () {} } }
  const webdav = require('../../app/server/webdav-sync')
  let beforeRedirect
  t.mock.method(axios, 'create', config => {
    beforeRedirect = config.beforeRedirect
    return { request: async () => ({ status: 207 }) }
  })
  await webdav('test', [], 'https://one.example/dav####alice####fixture', '')
  assert.doesNotThrow(() => beforeRedirect({ href: 'https://one.example:443/next' }))
  assert.throws(() => beforeRedirect({ href: 'https://two.example/next' }), /origin/)
  assert.throws(() => beforeRedirect({ href: 'http://one.example/next' }), /origin/)
})
