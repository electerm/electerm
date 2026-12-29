process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')

function loaded (name) {
  return !!require.cache[require.resolve(name)]
}

test('common dispatch loads only the requested optional handler', async () => {
  const { dispatchCommon } = require('../../app/server/dispatch-center')
  const replies = []
  const peer = { s: reply => replies.push(reply) }
  assert.equal(loaded('../../app/server/fs'), false)
  assert.equal(loaded('axios'), false)
  assert.equal(loaded('electerm-sync'), false)

  await dispatchCommon(peer, { action: 'fs', id: 1, func: 'unknown' })
  assert.equal(replies[0].id, 1)
  assert.match(replies[0].error.message, /invalid fs function/)
  assert.equal(loaded('../../app/server/fs'), true)
  assert.equal(loaded('../../app/server/sync'), false)
  assert.equal(loaded('../../app/server/fetch'), false)
})

test('terminal protocol detection leaves transfer engines unloaded', () => {
  require('../../app/server/zmodem')
  require('../../app/server/trzsz')
  assert.equal(loaded('zmodem2'), false)
  assert.equal(loaded('trzsz2'), false)
})
