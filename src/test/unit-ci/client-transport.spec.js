const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')

let fetch, createSftp, deliver
const sent = []
before(async () => {
  global.window = {
    pre: { transferKeys: ['pause', 'resume', 'destroy'], ipcOnEvent () {} },
    store: { config: { tokenElecterm: 'test' } },
    et: {},
    worker: {
      addEventListener (name, fn) { if (name === 'message') deliver = fn },
      postMessage (message) { sent.push(message) }
    }
  }
  fetch = (await import('../../client/common/fetch-from-server.ts')).default
  createSftp = (await import('../../client/common/sftp.ts')).default
})
after(() => { delete global.window })

test('the desktop channel rejects an early request before sending a handshake', async t => {
  const config = window.store.config
  window.store.config = {}
  const desktop = t.mock.fn()
  try {
    window.et.openCommonChannel = desktop
    await assert.rejects(fetch({ action: 'early' }), /settings not loaded/)
    assert.equal(desktop.mock.callCount(), 0)
  } finally {
    window.store.config = config
    delete window.et.openCommonChannel
  }
})

test('an early worker close fails opening SFTP without sending a command', async () => {
  sent.length = 0
  const opening = createSftp('terminal')
  const [create] = sent
  assert.equal(create.type, 'sftp')
  deliver({ data: { action: 'close', id: create.id } })
  await assert.rejects(opening, /Unable to open SFTP channel/)
  assert.equal(sent.length, 1)
})

test('a disconnected worker file channel reports that it is no longer usable', async () => {
  sent.length = 0
  const opening = createSftp('terminal')
  const { id } = sent[0]
  deliver({ data: { action: 'create', id } })
  const client = await opening
  assert.equal(client.ws.connected, true)
  deliver({ data: { action: 'close', id } })
  assert.equal(client.ws.connected, false)
})

test('concurrent fetches share a failed worker handshake and retry on a fresh desktop channel', async t => {
  sent.length = 0
  const first = fetch({ action: 'first' })
  const second = fetch({ action: 'second' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].type, 'common')
  deliver({ data: { action: 'close', id: sent[0].id } })
  await Promise.all([first, second].map(request => assert.rejects(request, /Unable to open common channel/)))
  assert.equal(window.et.wsOpened, false)
  const dispose = t.mock.fn()
  const pending = new Map()
  window.et.openCommonChannel = t.mock.fn(async () => ({
    once (reply, id) {
      pending.set(id, reply)
      return dispose
    },
    s ({ id, action }) {
      pending.get(id)({ id, data: action })
    }
  }))
  const result = await Promise.all(['a', 'b'].map(action => fetch({ action })))
  assert.deepEqual(result, ['a', 'b'])
  assert.equal(window.et.openCommonChannel.mock.callCount(), 1)
  assert.equal(dispose.mock.callCount(), 2)
  // Untyped callers must not change the id paired with the pending callback.
  assert.equal(await fetch({ action: 'fetch', id: 'custom' }), 'fetch')
  assert.equal(pending.has('custom'), false)
})

test('a retained worker socket can recover after a failed reconnect', { timeout: 3000 }, async () => {
  delete window.et.openCommonChannel
  window.et.wsOpened = false
  sent.length = 0
  const open = async () => {
    const opening = window.wsFetch({ action: 'fetch' }, { silent: true })
    const create = sent.at(-1)
    assert.equal(create.action, 'create')
    deliver({ data: { id: create.id, action: 'create', persist: true } })
    await new Promise(resolve => setImmediate(resolve))
    const request = sent.at(-1)
    assert.equal(request.action, 's')
    return { opening, id: request.args[0].id, socketId: create.id }
  }
  const first = await open()
  deliver({ data: { id: first.id, data: { error: 'HTTP failure' } } })
  await assert.rejects(first.opening, /HTTP failure/)
  const handler = () => {}
  window.et.commonWs.addEventListener('message', handler)
  const pending = fetch({ action: 'fetch' })
  deliver({ data: { action: 'close', id: first.socketId } })
  await assert.rejects(pending, /Connection closed/)
  window.et.commonWs.removeEventListener('message', handler)
  const retry = fetch({ action: 'fetch' })
  assert.equal(sent.at(-1).action, 'create')
  deliver({ data: { action: 'close', id: first.socketId } })
  await assert.rejects(retry, /Unable to open common channel/)
  const last = await open()
  assert.equal(window.et.commonWs.connected, true)
  deliver({ data: { id: last.id, data: { data: 'ready' } } })
  assert.equal(await last.opening, 'ready')
  assert.equal(sent.filter(msg => msg.action === 'addEventListener').length, 1)
})

test('a burst of file requests settles each id once across replies and disconnection', async () => {
  const { default: init } = await import('../../client/common/ws.ts')
  const id = 'burst'
  const opening = init('common', id, undefined, true)
  deliver({ data: { action: 'create', id, persist: true } })
  const socket = await opening
  const count = 2048
  const settled = new Array(count).fill(0)
  for (let i = 0; i < count; i++) {
    socket.once(() => { settled[i]++ }, 'stat-' + i, () => { settled[i]-- })
  }
  for (let i = count - 1; i >= 0; i -= 2) {
    deliver({ data: { id: 'stat-' + i, data: { data: true } } })
  }
  deliver({ data: { action: 'close', id } })
  deliver({ data: { action: 'close', id } })
  deliver({ data: { id: 'stat-0', data: { data: true } } })
  assert.ok(settled.every((value, index) => value === (index % 2 ? 1 : -1)))
})
