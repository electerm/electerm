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

test('an early worker close fails opening SFTP without sending a command', async () => {
  sent.length = 0
  const opening = createSftp('terminal')
  const [create] = sent
  assert.equal(create.type, 'sftp')
  deliver({ data: { action: 'close', id: create.id } })
  await assert.rejects(opening, /Unable to open SFTP channel/)
  assert.equal(sent.length, 1)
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
})
