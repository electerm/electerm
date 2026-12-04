process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

test('a canceled transfer discards a late dedicated SFTP channel or refusal', async t => {
  // Electron provides original-fs. Use Node's fs for the local endpoint here.
  const load = Module._load
  const stub = t.mock.method(Module, '_load', function (name, ...args) {
    if (name === 'original-fs') return require('node:fs')
    return load.call(this, name, ...args)
  })
  const { Transfer } = require('../../app/server/transfer')
  stub.mock.restore()

  for (const error of [null, new Error('SSH tab closed')]) {
    let reply
    const shared = { open: t.mock.fn() }
    const dedicated = { open: t.mock.fn(), end: t.mock.fn() }
    const transfer = new Transfer({
      sftp: shared,
      conn: { sftp (callback) { reply = callback } }
    })
    const report = t.mock.method(transfer, 'onError')
    transfer.destroy()
    transfer.kill() // Finish the deferred cleanup before delivering the reply.
    reply(error, error ? undefined : dedicated)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(dedicated.end.mock.callCount(), error ? 0 : 1)
    assert.equal(dedicated.open.mock.callCount(), 0)
    assert.equal(shared.open.mock.callCount(), 0)
    assert.equal(report.mock.callCount(), 0)
    assert.equal(transfer.src, null)
  }
})
