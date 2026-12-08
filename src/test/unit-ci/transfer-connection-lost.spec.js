const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

// Drives src/client/common/transfer.js against a fake worker, the way
// src/test/unit-ci/worker-once-dispatch.spec.js drives the worker itself.
//
// Regression guard for electerm-web#31: a transfer socket is not persistent,
// and the server destroys the transfer as soon as it closes, so a dropped
// websocket used to leave the page with a pending `transfer:end`/`transfer:err`
// entry that clearOnces() simply deleted -- no end, no error, and a panel row
// that showed a percentage forever. transfer.js now passes the `onClose`
// callback that ws.once() already offered.
//
// The other half of the guard: the three deliberate teardowns (end, err,
// destroy/cancel) close the socket themselves, so a naive onClose would report
// "connection lost" after every successful transfer and every cancel.

const frames = []
let deliver = () => {}

global.window = {
  pre: { transferKeys: ['pause', 'resume', 'destroy'] },
  store: { config: {} },
  worker: {
    addEventListener (type, cb) {
      if (type === 'message') {
        deliver = cb
      }
    },
    postMessage (data) {
      frames.push(data)
    }
  }
}

let createTransfer

before(async () => {
  const mod = await import('../../client/common/transfer.js')
  createTransfer = mod.default
})

// Opens a transfer and answers the worker's `create` frame, which is what the
// real worker sends once the websocket is up.
const start = async () => {
  frames.length = 0
  const events = { data: [], end: [], error: [] }
  const promise = createTransfer({
    sftpId: 'sftp-1',
    isFtp: false,
    type: 'download',
    remotePath: '/remote/big.iso',
    localPath: '/tmp/big.iso',
    onData: d => events.data.push(d),
    onEnd: a => events.end.push(a),
    onError: e => events.error.push(e)
  })
  const create = frames.find(f => f.action === 'create')
  assert.ok(create, 'the transfer should open a transfer socket')
  deliver({ data: { id: create.id, action: 'create' } })
  const transfer = await promise
  return { transfer, id: create.id, events }
}

// what the worker sends when the socket dies
const dropSocket = id => deliver({ data: { id, action: 'close' } })

describe('transfer socket teardown', () => {
  test('a canceled subtransfer cannot start writing when its socket opens late', async () => {
    frames.length = 0
    const abort = new AbortController()
    const opening = createTransfer({ sftpId: 'files', signal: abort.signal })
    const create = frames.find(f => f.action === 'create')
    abort.abort()
    deliver({ data: { id: create.id, action: 'create' } })
    await assert.rejects(opening, { name: 'AbortError' })
    assert.equal(frames.some(f => f.args?.[0]?.action === 'transfer-new'), false)
    assert.ok(frames.some(f => f.wsId === create.id && f.action === 'close'))
  })

  test('rejects a transfer when the web worker reports close before open', async () => {
    frames.length = 0
    const opening = createTransfer({ sftpId: 'files' })
    const create = frames.find(f => f.action === 'create')
    dropSocket(create.id)
    await assert.rejects(opening, /Unable to open transfer channel/)
    assert.equal(frames.some(f => f.args?.[0]?.action === 'transfer-new'), false)
  })

  test('closes an opened channel when the first transfer request fails', async t => {
    const error = new Error('Transfer channel closed during setup')
    const close = t.mock.fn()
    window.et = { openFileSocket: async () => ({ s: () => { throw error }, close }) }
    t.after(() => { delete window.et })
    await assert.rejects(createTransfer({ session: { attachToken: 'test' } }), err => err === error)
    assert.equal(close.mock.callCount(), 1)
  })

  test('reports an error when the socket dies mid-transfer', async () => {
    const { id, events } = await start()
    dropSocket(id)
    assert.equal(events.end.length, 0)
    assert.equal(events.error.length, 1, 'a lost socket must settle the transfer')
    assert.equal(events.error[0].message, 'Connection lost')
    // and the dead socket is torn down rather than left in the page's registry
    assert.ok(
      frames.some(f => f.action === 'close' && f.wsId === id),
      'the transfer socket should be closed'
    )
  })

  test('reports one error only, though both pending callbacks are rejected', async () => {
    const { id, events } = await start()
    // both the end and the err callback are pending, so clearOnces() rejects
    // both of them
    dropSocket(id)
    assert.equal(events.error.length, 1)
  })

  test('stays quiet on a successful transfer', async () => {
    const { id, events } = await start()
    deliver({ data: { id: 'transfer:end:' + id, data: { size: 1024 } } })
    assert.equal(events.end.length, 1)
    assert.deepEqual(events.end[0], { size: 1024 })
    // Completing the transfer closes the socket, which rejects the
    // still-pending err callback -- that must not surface as a lost connection
    assert.equal(events.error.length, 0)
  })

  test('stays quiet on a server-reported transfer error', async () => {
    const { id, events } = await start()
    deliver({
      data: {
        id: 'transfer:err:' + id,
        data: { error: { message: 'No response from server', stack: '' } }
      }
    })
    assert.equal(events.end.length, 0)
    assert.equal(events.error.length, 1)
    assert.equal(events.error[0].message, 'No response from server')
  })

  test('stays quiet when the user cancels', async () => {
    const { transfer, id, events } = await start()
    transfer.destroy()
    transfer.destroy()
    assert.equal(events.end.length, 0)
    assert.equal(events.error.length, 0)
    assert.equal(frames.filter(f => f.wsId === id && f.args?.[0]?.func === 'destroy').length, 1)
    assert.equal(frames.filter(f => f.wsId === id && f.action === 'close').length, 1)
  })

  test('desktop completion delivers the copied size to transfer history', async t => {
    const { DesktopRpcSocket } = await import('../../client/entry/desktop-rpc-socket.js')
    t.after(() => { delete window.et })
    for (const data of [{ transferred: 1048576, size: 1048576 }, { transferred: 0, size: 0 }, null]) {
      const peer = new DesktopRpcSocket(() => {}, () => {})
      peer.connected = true
      window.et = { openFileSocket: async () => peer }
      const onEnd = t.mock.fn()
      const transfer = await createTransfer({ session: { attachToken: 'test' }, onEnd })
      peer.receive({ id: 'transfer:end:' + transfer.id, data })
      assert.deepEqual(onEnd.mock.calls[0].arguments, [data ?? {}])
    }
  })

  test('a desktop port drop allows the error handler to destroy the transfer exactly once', async t => {
    const { DesktopRpcSocket } = await import('../../client/entry/desktop-rpc-socket.js')
    const send = t.mock.fn()
    const close = t.mock.fn()
    const peer = new DesktopRpcSocket(send, close)
    peer.connected = true
    window.et = { openFileSocket: async () => peer }
    t.after(() => { delete window.et })
    const errors = []
    const transfer = await createTransfer({
      session: { attachToken: 'test' },
      onError: err => {
        // The transfer panel cancels synchronously before removing its row.
        transfer.destroy()
        errors.push(err.message)
      }
    })
    peer.disconnected(new Error('Connection closed before the request completed'))
    transfer.destroy()
    assert.deepEqual(errors, ['Connection lost'])
    assert.deepEqual(send.mock.calls.map(call => call.arguments[0].action), ['transfer-new'])
    assert.equal(close.mock.callCount(), 1)
    assert.equal(peer.pending.size, 0)
  })

  test('cancellation still finishes when sending destroy fails before the close event', async t => {
    const { DesktopRpcSocket } = await import('../../client/entry/desktop-rpc-socket.js')
    const close = t.mock.fn()
    const peer = new DesktopRpcSocket(msg => {
      if (msg.func === 'destroy') throw new Error('Port closed')
    }, close)
    peer.connected = true
    window.et = { openFileSocket: async () => peer }
    t.after(() => { delete window.et })
    const transfer = await createTransfer({ session: { attachToken: 'test' } })
    transfer.destroy()
    transfer.destroy()
    assert.equal(close.mock.callCount(), 1)
  })
})
