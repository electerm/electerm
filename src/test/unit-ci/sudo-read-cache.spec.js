const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { SudoReadCache } = require('../../app/server/sudo-read-cache')

const denied = { denied: true }
const miss = (cache, op = 'list', path = '/private') =>
  cache.read(op, path, undefined, true, () => assert.fail('unexpected credential reuse'))

test('sudo reads fetch fresh data within a fixed five-minute window scoped to connection, action and path', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100 })
  const cache = new SudoReadCache(new EventEmitter())
  let calls = 0
  const run = async password => {
    assert.equal(password, 'test')
    return { challenged: true, result: ++calls }
  }
  assert.equal(await cache.read('list', '/private', 'test', true, run), 1)
  assert.deepEqual(await miss(cache, 'preview'), denied)
  assert.deepEqual(await miss(cache, 'list', '/private/sub'), denied)
  assert.deepEqual(await miss(new SudoReadCache(new EventEmitter())), denied)
  await assert.rejects(miss(cache, 'rm'), /Invalid sudo read/)
  t.mock.timers.tick(299999)
  assert.equal(await cache.read('list', '/private', undefined, true, run), 2)
  t.mock.timers.tick(1)
  assert.deepEqual(await miss(cache), denied)
})

test('opt-out, failed credentials and revoked access do not allow retries', async () => {
  const cache = new SudoReadCache(new EventEmitter())
  const ok = async () => ({ challenged: true, result: [] })
  const fail = async () => { throw Object.assign(new Error('denied'), { sudoDenied: true }) }
  await cache.read('list', '/private', 'test', false, ok)
  assert.deepEqual(await miss(cache), denied)
  await assert.rejects(cache.read('list', '/private', 'wrong', true, fail), /denied/)
  assert.deepEqual(await miss(cache), denied)
  await cache.read('list', '/private', 'test', true, ok)
  assert.deepEqual(await cache.read('list', '/private', undefined, true, fail), denied)
  assert.deepEqual(await miss(cache), denied)
})

test('passwordless reads discard unused passwords and disconnect ends reuse', async () => {
  const client = new EventEmitter()
  const cache = new SudoReadCache(client)
  await cache.read('preview', '/private', 'unused', true, async () => ({ challenged: false, result: 'first' }))
  const result = await cache.read('preview', '/private', undefined, true, async password => {
    assert.equal(password, '')
    return { result: 'second' }
  })
  assert.equal(result, 'second')
  client.emit('close')
  await assert.rejects(miss(cache, 'preview'), /Invalid sudo read/)
  assert.equal(client.listenerCount('close'), 0)
})
