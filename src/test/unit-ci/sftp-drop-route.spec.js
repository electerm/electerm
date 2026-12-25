const { test } = require('node:test')
const assert = require('node:assert/strict')
const route = import('../../client/components/sftp/drop-route.js')

test('split-pane transfers use the connection that owns the remote path', async () => {
  const { dropRoute } = await route
  const a = { id: 'a', host: 'server', port: 2022 }
  const b = { id: 'b', host: 'server', port: 22 }
  const remote = { type: 'remote', tabId: a.id, host: a.host }
  const local = { type: 'local', tabId: b.id }
  assert.deepEqual(dropRoute([remote], 'local', b, [a, b]), { tab: a, remoteToRemote: false })
  assert.deepEqual(dropRoute([remote], 'remote', b, [a, b]), { tab: a, remoteToRemote: true })
  assert.deepEqual(dropRoute([remote], 'remote', a, [a, b]), { tab: a })
  assert.deepEqual(dropRoute([local], 'remote', a, [a, b]), { tab: a })
  assert.deepEqual(dropRoute([{ type: 'local' }], 'remote', b, [a, b]), { tab: b })
  assert.equal(dropRoute([remote], 'remote', b, [b]), null)
  assert.equal(dropRoute([remote, local], 'remote', b, [a, b]), null)
})
