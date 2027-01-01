const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { transferKeys } = require('../../app/common/constants')

let createSftp
const session = { attachToken: 'test' }

before(async () => {
  global.window = { pre: { transferKeys }, et: {} }
  createSftp = (await import('../../client/common/sftp.ts')).default
})
after(() => { delete global.window })

function socket (t, account) {
  const sent = []
  const pending = new Map()
  const ws = {
    s (request) {
      sent.push(request)
      if (request.action === 'ftp-resume') pending.get(request.uid).reply({ data: account })
    },
    once: (reply, uid, reject) => pending.set(uid, { reply, reject }),
    addEventListener () {},
    removeEventListener () {},
    close: t.mock.fn()
  }
  window.et.openFileSocket = t.mock.fn(async () => ws)
  return { ws, sent, pending }
}

test('SFTP exposes the client allowlist and detached methods send correlated RPCs', async t => {
  const { instSftpKeys, transferTypeMap } = await import('../../client/common/constants/transfer.ts')
  const { ws, sent, pending } = socket(t)
  const client = await createSftp('term', undefined, 22, session)
  const { id } = client
  assert.equal(client.ws, ws)
  assert.deepEqual(sent, [{ action: 'sftp-new', type: 'sftp', terminalId: 'term', id }])
  assert.deepEqual(Object.keys(client).filter(key => typeof client[key] === 'function'), instSftpKeys)
  for (const func of instSftpKeys) {
    if (transferTypeMap[func]) continue
    const detached = client[func]
    const args = ['/dir', null, false]
    const result = detached(...args)
    const { uid } = sent.at(-1)
    assert.ok(uid.startsWith(func + ':'))
    assert.deepEqual(sent.at(-1), { action: 'sftp-func', type: 'sftp', terminalId: 'term', id, uid, func, args })
    pending.get(uid).reply({ data: func })
    assert.equal(await result, func)
  }
  await client.destroy()
  assert.deepEqual(sent.at(-1), { action: 'sftp-destroy', id, terminalId: 'term' })
  assert.equal(ws.close.mock.callCount(), 1)
})

test('RPC errors and socket closure reject the matching request', async t => {
  const { ws, sent, pending } = socket(t)
  const client = await createSftp('term', 'sftp', 22, session)
  const first = client.list('/first')
  const second = client.list('/second')
  pending.get(sent[2].uid).reply({ error: { message: 'missing directory' } })
  await assert.rejects(second, /missing directory/)
  const error = new Error('closed')
  pending.get(sent[1].uid).reject(error)
  await assert.rejects(first, err => err === error)
  ws.connected = false
  await client.destroy()
  assert.equal(sent.length, 3)
  assert.equal(ws.close.mock.callCount(), 1)
})

test('resuming FTP restores the account and moving blocks RPCs and transfers', async t => {
  const account = { username: 'user' }
  const { sent } = socket(t, account)
  const client = await createSftp('term', 'ftp', 21, session, 'saved')
  const { uid } = sent[0]
  assert.deepEqual(sent, [{ action: 'ftp-resume', uid }])
  assert.equal(client.account, account)
  assert.equal(client.id, 'saved')
  const { mkdir, download, upload } = client
  client.moving = true
  await assert.rejects(mkdir('/dir'), /FTP tab is moving/)
  await assert.rejects(download({}), /FTP tab is moving/)
  assert.equal(sent.length, 1)
  assert.equal(window.et.openFileSocket.mock.callCount(), 1)
  client.moving = false
  for (const [type, operation] of Object.entries({ download, upload })) {
    const transfer = await operation({ remotePath: '/dir', type: 'ignored' })
    assert.deepEqual(window.et.openFileSocket.mock.calls.at(-1).arguments, [
      session, { route: 'transfer', id: transfer.id, query: { sftpId: 'saved' }, protocols: [] }
    ])
    assert.deepEqual(sent.at(-1), {
      action: 'transfer-new',
      id: transfer.id,
      sftpId: 'saved',
      type,
      terminalId: 'term',
      port: 21,
      isFtp: true,
      remotePath: '/dir'
    })
    transfer.destroy()
  }
})

test('a failed asynchronous reply subscription rejects the waiting file operation', async t => {
  const { ws } = socket(t)
  const client = await createSftp('term', 'sftp', 22, session)
  ws.once = async () => { throw new Error('subscription failed') }
  await assert.rejects(client.list('/dir'), /subscription failed/)
  assert.equal(ws.close.mock.callCount(), 0)
  const { ws: resume } = socket(t)
  resume.once = ws.once
  resume.s = () => {}
  await assert.rejects(createSftp('term', 'ftp', 22, session, 'move'), /subscription failed/)
  assert.equal(resume.close.mock.callCount(), 1)
})

test('a failed transfer subscription closes once and reports the lost connection', async t => {
  const { ws } = socket(t)
  const client = await createSftp('term', 'sftp', 22, session)
  ws.once = async () => { throw new Error('subscription failed') }
  const onError = t.mock.fn()
  const transfer = await client.download({ onError })
  await new Promise(resolve => setImmediate(resolve))
  transfer.destroy()
  assert.equal(onError.mock.callCount(), 1)
  assert.equal(ws.close.mock.callCount(), 1)
})

test('a failed initial file channel send closes the unclaimed socket', async t => {
  const { ws } = socket(t)
  ws.s = () => { throw new Error('send failed') }
  await assert.rejects(createSftp('term', 'sftp', 22, session), /send failed/)
  assert.equal(ws.close.mock.callCount(), 1)
})
