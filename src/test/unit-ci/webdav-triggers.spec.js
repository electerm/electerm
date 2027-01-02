const { test } = require('node:test')
const assert = require('node:assert/strict')
const startWebdav = require('../e2e/common/test-webdav')

function loadWebdav () {
  const logPath = require.resolve('../../app/common/log')
  require.cache[logPath] = { exports: { info () {}, error () {} } }
  return require('../../app/server/webdav-sync')
}

test('WebDAV download retrieves triggers uploaded via WebDAV sync', async t => {
  const server = await startWebdav()
  t.after(() => server.close())
  const webdav = loadWebdav()
  const token = `${server.url}####alice####fixture####false`
  const triggers = JSON.stringify([{ id: 't1', name: 'Alert on error', pattern: 'ERROR' }])
  const order = JSON.stringify(['t1'])

  const uploaded = await webdav('upload', [{
    'triggers.json': triggers,
    'triggers.order.json': order,
    'bookmarks.json': '[]'
  }], token, '')
  assert.deepEqual(uploaded, { success: true })
  assert.equal(server.files.get('/electerm/triggers.json'), triggers)

  const downloaded = await webdav('download', [], token, '')
  assert.equal(downloaded.files['triggers.json']?.content, triggers)
  assert.equal(downloaded.files['triggers.order.json']?.content, order)
})

test('WebDAV download covers every table listed in dbNamesForSync', async t => {
  const { dbNamesForSync } = await import('../../client/common/db-names.ts')
  const server = await startWebdav()
  t.after(() => server.close())
  const webdav = loadWebdav()
  const token = `${server.url}####alice####fixture####false`
  const payload = {
    'userConfig.json': '{"fontSize":14}',
    'electerm-status.json': '{"lastSyncTime":1}'
  }
  for (const name of dbNamesForSync) {
    payload[`${name}.json`] = JSON.stringify([{ id: `${name}-1` }])
    payload[`${name}.order.json`] = JSON.stringify([`${name}-1`])
  }

  const uploaded = await webdav('upload', [payload], token, '')
  assert.deepEqual(uploaded, { success: true })

  const downloaded = await webdav('download', [], token, '')
  for (const [filename, content] of Object.entries(payload)) {
    assert.equal(downloaded.files[filename]?.content, content, `missing ${filename} from WebDAV download`)
  }
})
