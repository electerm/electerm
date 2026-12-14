process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const sync = require('../../app/server/sync')

// Exercise the installed electerm-sync and Axios with a local cloud endpoint.
async function cloud (t, respond) {
  const server = createServer(respond)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const token = `test####http://127.0.0.1:${server.address().port}/api/sync`
  return async (body) => {
    let reply
    await sync({ s: result => { reply = result } }, {
      id: 1, type: 'cloud', func: 'update', args: ['cloud', body], token
    })
    return reply
  }
}

test('cloud sends the full 2 MiB upload and keeps the normal success response', async t => {
  let received = ''
  const upload = await cloud(t, async (req, res) => {
    req.setEncoding('utf8')
    for await (const chunk of req) received += chunk
    res.setHeader('X-Sync-Warn', 'payload-near-limit')
    res.end('ok')
  })
  const overhead = Buffer.byteLength(JSON.stringify({ content: '' }))
  const body = { content: 'x'.repeat(2 * 1024 * 1024 - overhead) }
  assert.deepEqual(await upload(body), { id: 1, data: 'ok' })
  assert.equal(received, JSON.stringify(body))
})

test('cloud relays the item warning only for the upload that received it', async t => {
  let calls = 0
  const upload = await cloud(t, (req, res) => {
    req.resume()
    if (++calls < 3) {
      res.setHeader('X-Sync-Warn', 'item-near-limit')
      res.setHeader('X-Sync-Item-KB', calls === 1 ? '371' : 'invalid')
      res.setHeader('X-Sync-Item-Max-KB', '400')
    }
    res.end('ok')
  })
  assert.deepEqual(await upload({}), { id: 1, data: { storageWarning: { kb: 371, maxKb: 400 } } })
  assert.deepEqual(await upload({}), { id: 1, data: 'ok' })
  assert.deepEqual(await upload({}), { id: 1, data: 'ok' })
})

test('cloud forwards the server storage refusal to the renderer', async t => {
  const upload = await cloud(t, (req, res) => {
    req.resume()
    res.writeHead(413)
    res.end('sync data too large after compression and encryption, max 400KB stored.')
  })
  const reply = await upload({})
  assert.match(reply.error.message, /413/)
  assert.match(reply.error.message, /400KB stored/)
  assert.equal(reply.data, undefined)
})
